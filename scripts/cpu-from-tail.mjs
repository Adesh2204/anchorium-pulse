#!/usr/bin/env node
/**
 * Turns a `wrangler tail <worker> --format json > tail.jsonl` capture into a per-route CPU table.
 *
 *   node scripts/cpu-from-tail.mjs tail.jsonl [--ua anchorium-loadtest] [--md out.md]
 *
 * Wrangler prints one pretty-printed JSON object per event, back to back, so this splits on brace depth.
 * Reports per route: requests, outcome != ok (exceededCpu = error 1102), CPU p50/p99/max in ms.
 */
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args[0];
const flag = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const ua = flag("ua", "");
const md = flag("md", "");

const text = readFileSync(file, "utf8");
const events = [];
let depth = 0;
let startIdx = -1;
let inStr = false;
let esc = false;
for (let i = 0; i < text.length; i++) {
  const c = text[i];
  if (inStr) {
    if (esc) esc = false;
    else if (c === "\\") esc = true;
    else if (c === '"') inStr = false;
    continue;
  }
  if (c === '"') inStr = true;
  else if (c === "{") {
    if (depth === 0) startIdx = i;
    depth++;
  } else if (c === "}") {
    depth--;
    if (depth === 0 && startIdx >= 0) {
      try {
        events.push(JSON.parse(text.slice(startIdx, i + 1)));
      } catch {
        /* partial object at the end of a capture */
      }
      startIdx = -1;
    }
  }
}

const rows = new Map();
let total = 0;
for (const e of events) {
  const req = e?.event?.request;
  const scheduled = e?.event?.cron;
  let key;
  if (req) {
    if (ua && !(req.headers?.["user-agent"] ?? "").includes(ua)) continue;
    const u = new URL(req.url);
    key = `${req.method} ${u.pathname}`;
  } else if (scheduled) key = `cron ${scheduled}`;
  else continue;
  total++;
  if (!rows.has(key)) rows.set(key, { cpu: [], bad: 0, outcomes: {} });
  const r = rows.get(key);
  r.cpu.push(Number(e.cpuTime ?? 0));
  if (e.outcome !== "ok") r.bad++;
  r.outcomes[e.outcome] = (r.outcomes[e.outcome] ?? 0) + 1;
}

const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0;
};
const lines = ["| route | n | outcome≠ok (1102) | CPU p50 ms | CPU p99 ms | CPU max ms |", "|---|---:|---:|---:|---:|---:|"];
const all = [];
let allBad = 0;
for (const [k, r] of [...rows].sort((a, b) => pct(b[1].cpu, 99) - pct(a[1].cpu, 99))) {
  all.push(...r.cpu);
  allBad += r.bad;
  const outs = Object.entries(r.outcomes).filter(([o]) => o !== "ok").map(([o, n]) => `${o}:${n}`).join(" ");
  lines.push(`| ${k} | ${r.cpu.length} | ${r.bad}${outs ? ` (${outs})` : ""} | ${pct(r.cpu, 50)} | ${pct(r.cpu, 99)} | ${Math.max(...r.cpu)} |`);
}
lines.push(`| **all Worker invocations** | ${total} | ${allBad} | ${pct(all, 50)} | ${pct(all, 99)} | ${all.length ? Math.max(...all) : 0} |`);
const out = lines.join("\n");
console.log(out);
if (md) writeFileSync(md, out + "\n");
