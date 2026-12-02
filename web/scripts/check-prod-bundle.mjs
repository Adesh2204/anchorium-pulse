#!/usr/bin/env node
// Fails (exit 1) if the production build contains sample names, mock contracts, testnet code, "coming soon" copy,
// Vercel URLs or credentials. Scans the static pages (out/) and the bundled API Worker.
// Usage: node scripts/check-prod-bundle.mjs [dir ...]   (default: out)   scripts/cf-deploy.mjs runs it on every deploy.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import path from "node:path";

const ROOTS = process.argv.slice(2).length ? process.argv.slice(2) : ["out"];
const EXT = /\.(js|mjs|cjs|html|json|rsc|txt|css|body|meta|md)$/;

/** [label, pattern]. Each is something a real-money mainnet build must never ship. */
const FORBIDDEN = [
  ["sample name chai.ai", /chai\.ai/i],
  ["sample name cloudnode.ai", /cloudnode\.ai/i],
  ["sample name globalpass.ai", /globalpass\.ai/i],
  ["sample people (Rohan/priya)", /\b(Rohan|priya\.ai)\b/],
  ["MockAgentID", /MockAgentID/],
  ["mock mint ABI", /function mint\(address to, ?string handle\)/],
  ["staging/practice mint UI", /staging-mint|practice-mint|Mint a practice/i],
  ["practice mode copy", /practice mode/i],
  ["testnet faucet link", /testnet-faucet/i],
  ["testnet explorer", /testnet\.bscscan\.com/i],
  ["testnet RPC", /bsc-testnet|prebsc|data-seed-prebsc/i],
  ["chain 97 config", /\b(chainId|id)\s*:\s*97\b/],
  ["viem bscTestnet", /bscTestnet/],
  // Mainnet content rules (no sample people/orders, BNB + USDT only, no local chain, no demo shop).
  ["sample person Rohan", /\bRohan\b/],
  ["sample person priya", /priya/i],
  ["coming soon copy", /coming soon/i],
  ["launching soon copy", /launching soon/i],
  ["sample order AP-4821", /AP-4821/],
  ["sample product Prompt Pack", /Prompt Pack/i],
  ["local Anvil chain", /\banvil/i],
  ["coin not on mainnet (USDC/BTC/SOL/NEAR)", /["'`\s(]\b(USDC|BTC|SOL|NEAR)\b/],
  ["seven coins copy", /seven coins/i],
  ["Demo Shop", /Demo Shop/],
  ["faucet", /faucet/i],
  // Hosting is Cloudflare only: no retired Vercel URLs. (Env names are not checked: next-auth and Next.js read
  // VERCEL_URL / VERCEL_ENV internally, which is harmless on Workers.)
  ["Vercel URL", /\.vercel\.app/i],
  // No credentials in the shipped files.
  ["database credentials", /mongodb(\+srv)?:\/\/[^\s"'@/]+:[^\s"'@/]+@/i],
  ["MongoDB connection string", /mongodb\+srv/i],
  ["Google OAuth client secret", /GOCSPX-/],
];

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "cache") continue;
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) yield* files(p);
    else if (EXT.test(name) && !name.endsWith(".map")) yield p;
  }
}

const roots = ROOTS.filter((r) => existsSync(r));
if (!roots.length) {
  console.error(`check-prod-bundle: none of ${ROOTS.join(", ")} exists. Build first (npm run deploy -- --dry-run).`);
  process.exit(2);
}

let scanned = 0;
const hits = [];
for (const root of roots) {
  for (const file of files(root)) {
    scanned++;
    const text = readFileSync(file, "utf8");
    for (const [label, re] of FORBIDDEN) {
      const m = re.exec(text);
      if (m) hits.push({ label, file, snippet: text.slice(Math.max(0, m.index - 60), m.index + 60).replace(/\s+/g, " ") });
    }
  }
}

if (hits.length) {
  console.error(`check-prod-bundle: FAILED, ${hits.length} forbidden match(es) in ${scanned} files:`);
  for (const h of hits) console.error(`  [${h.label}] ${h.file}\n      …${h.snippet}…`);
  process.exit(1);
}
console.log(`check-prod-bundle: OK (${scanned} files in ${roots.join(", ")}; ${FORBIDDEN.length} patterns)`);
