#!/usr/bin/env node
/**
 * Greps what production actually serves: every page, every /_next/static chunk those pages load, and /SKILL.md.
 *
 *   node scripts/check-live.mjs [baseUrl]
 *
 * Words that must never ship (launch rule): sample people and orders, the local chain, coins not on mainnet, the Demo
 * Shop, faucets, "coming soon", database URLs and Google client secrets. `vercel` is reported separately: only
 * Next.js internals may contain it.
 */
const base = (process.argv[2] ?? "https://anchorium-pulse.anchorium-pulse-web.workers.dev").replace(/\/$/, "");
const PAGES = ["/", "/dashboard", "/login", "/start", "/agents", "/profile", "/orders", "/sponsor", "/privacy", "/terms", "/receipt", "/pay/x", "/split/1", "/escrow/1", "/l/x", "/order/G0000000", "/SKILL.md"];
const RULES = [
  ["chai.ai", /chai\.ai/i],
  ["priya", /priya/i],
  ["Rohan", /\bRohan\b/],
  ["AP-4821", /AP-4821/],
  ["Prompt Pack", /Prompt Pack/i],
  ["anvil", /anvil/i],
  ["USDC", /\bUSDC\b/],
  ["SOL", /["'`\s(]SOL\b/],
  ["NEAR", /["'`\s(]NEAR\b/],
  ["BTC", /\bBTC\b/],
  ["Demo Shop", /Demo Shop/i],
  ["faucet", /faucet/i],
  ["coming soon", /coming soon/i],
  ["mongodb+srv", /mongodb\+srv/i],
  ["GOCSPX", /GOCSPX/],
];
const seen = new Set();
const files = [];
async function get(path) {
  if (seen.has(path)) return;
  seen.add(path);
  const res = await fetch(base + path);
  const text = await res.text();
  files.push({ path, status: res.status, text });
  if (path.endsWith(".md")) return;
  for (const m of text.matchAll(/\/_next\/static\/[^"'\s)\\]+\.(?:js|css)/g)) await get(m[0]);
}
for (const p of PAGES) await get(p);
let bad = 0;
const vercel = [];
for (const f of files) {
  for (const [label, re] of RULES) {
    const m = re.exec(f.text);
    if (m) {
      bad++;
      console.log(`FOUND ${label} in ${f.path}: …${f.text.slice(Math.max(0, m.index - 50), m.index + 50).replace(/\s+/g, " ")}…`);
    }
  }
  if (/vercel/i.test(f.text)) vercel.push(f.path);
}
const total = files.reduce((n, f) => n + f.text.length, 0);
console.log(`${files.length} files (${(total / 1024).toFixed(0)} KiB) from ${base}: ${bad} forbidden match(es) for ${RULES.length} words.`);
console.log(`"vercel" appears in ${vercel.length} file(s)${vercel.length ? ` (${vercel.join(", ")}): Next.js internals` : ""}.`);
process.exit(bad ? 1 : 0);
