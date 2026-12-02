#!/usr/bin/env node
/**
 * Load test for the deployed site: a steady request rate across every page and GET API route.
 *
 *   node scripts/loadtest.mjs [baseUrl] [--rps 30] [--seconds 20] [--out file.json] [--routes a,b,c]
 *
 * Counts status codes and Cloudflare 1102 errors ("Worker exceeded resource limits"), and prints a per-route table.
 * CPU time per request is not visible from outside: read it from `wrangler tail --format json` running alongside
 * (scripts/cpu-from-tail.mjs turns that capture into a per-route p50/p99 table).
 */
import { writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const base = (args.find((a) => /^https?:\/\//.test(a)) ?? "https://anchorium-pulse.anchorium-pulse-web.workers.dev").replace(/\/$/, "");
const rps = Number(flag("rps", "30"));
const seconds = Number(flag("seconds", "20"));
const out = flag("out", "");

const DEFAULT_ROUTES = [
  "/",
  "/dashboard",
  "/login",
  "/start",
  "/agents",
  "/privacy",
  "/terms",
  "/profile",
  "/orders",
  "/sponsor",
  "/receipt",
  "/pay/friend.ai",
  "/split/1",
  "/escrow/1",
  "/api/health",
  "/api/config",
  "/api/stats",
  "/api/activity",
  "/api/coins",
  "/api/gas",
  "/api/quote?action=pay&fiat=INR&amount=50&token=NATIVE",
  "/api/siwe-nonce",
  "/api/auth/session",
];
const routes = flag("routes", "") ? flag("routes", "").split(",") : DEFAULT_ROUTES;

const results = [];
async function hit(route) {
  const t0 = performance.now();
  let status = 0;
  let is1102 = false;
  let ray = "";
  try {
    const res = await fetch(base + route, { redirect: "manual", headers: { "user-agent": "anchorium-loadtest/1" } });
    status = res.status;
    ray = res.headers.get("cf-ray") ?? "";
    const body = await res.text();
    is1102 = status >= 500 && /1102|exceeded resource limits/i.test(body);
  } catch (e) {
    status = -1;
  }
  results.push({ route, status, ms: Math.round(performance.now() - t0), is1102, ray });
}

const total = rps * seconds;
console.log(`${total} requests to ${base} at ${rps} rps over ${seconds}s across ${routes.length} routes`);
const inflight = [];
const start = performance.now();
for (let i = 0; i < total; i++) {
  const due = start + (i * 1000) / rps;
  const wait = due - performance.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  inflight.push(hit(routes[i % routes.length]));
}
await Promise.all(inflight);

const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0;
};
const by = new Map();
for (const r of results) {
  if (!by.has(r.route)) by.set(r.route, []);
  by.get(r.route).push(r);
}
const ok = (s) => s >= 200 && s < 400;
console.log("\nroute | n | ok | non-2xx/3xx | 1102 | p50 ms | p99 ms | statuses");
for (const [route, rs] of by) {
  const statuses = [...new Set(rs.map((r) => r.status))].join(",");
  console.log(
    `${route} | ${rs.length} | ${rs.filter((r) => ok(r.status)).length} | ${rs.filter((r) => !ok(r.status)).length} | ${rs.filter((r) => r.is1102).length} | ${pct(rs.map((r) => r.ms), 50)} | ${pct(rs.map((r) => r.ms), 99)} | ${statuses}`,
  );
}
const bad = results.filter((r) => !ok(r.status));
const e1102 = results.filter((r) => r.is1102);
console.log(`\nTOTAL ${results.length} · non-2xx/3xx ${bad.length} · 1102 ${e1102.length} · elapsed ${((performance.now() - start) / 1000).toFixed(1)}s`);
if (out) writeFileSync(out, JSON.stringify({ base, rps, seconds, at: new Date().toISOString(), results }, null, 1));
process.exit(bad.length ? 1 : 0);
