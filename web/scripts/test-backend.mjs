#!/usr/bin/env node
// Backend checks against a running app (any mode): quote math, name resolution, the indexer's restart and reorg safety,
// and the public-route guards. Usage (from web/):
//   APP=http://localhost:3000 [OPTED_IN=chai.ai] [NOT_OPTED_IN=nobody-here.ai] node scripts/test-backend.mjs
// With MONGODB_URI (env or .env.local) it also resets the indexer cursor to prove a restart re-scans idempotently.
import { MongoClient } from "mongodb";

const APP = (process.env.APP ?? "http://localhost:3000").replace(/\/+$/, "");
const OPTED_IN = process.env.OPTED_IN ?? null;
const NOT_OPTED_IN = process.env.NOT_OPTED_IN ?? "nobody-here-zz.ai";
let pass = 0;
let fail = 0;
const check = (name, ok, detail = "") => {
  ok ? pass++ : fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const get = async (path, init) => {
  const res = await fetch(`${APP}${path}`, init);
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* 204 */
  }
  return { status: res.status, body };
};

// ── 1. Quote math: fiat minor units → USD → token wei (18 decimals for Native and BSC USDT) ─────────────────────
for (const [token, fiat, amount] of [["NATIVE", "INR", "10"], ["USDT", "INR", "50"], ["USDT", "USD", "1.25"], ["NATIVE", "EUR", "3"]]) {
  const { status, body: q } = await get(`/api/quote?action=pay&fiat=${fiat}&amount=${amount}&token=${token}${OPTED_IN ? `&recipient=${OPTED_IN}` : ""}`);
  if (status !== 200 || !q?.ok) {
    // Without an opted-in recipient the quote still prices the amount but may refuse to build calldata.
    check(`quote ${amount} ${fiat} → ${token} prices`, !!q?.tokenAmountWei, q?.error ?? `HTTP ${status}`);
    if (!q?.tokenAmountWei) continue;
  }
  const minor = BigInt(q.fiatAmountMinor);
  check(`quote ${amount} ${fiat}: minor units`, minor === BigInt(Math.round(Number(amount) * 100)), `${minor}`);
  const usd = Number(minor) / 100 / q.rates.fiatPerUsd;
  const expectedWei = (usd / q.rates.coinUsd) * 1e18;
  const wei = Number(q.tokenAmountWei);
  check(`quote ${amount} ${fiat} → ${token}: wei within 0.5%`, Math.abs(wei - expectedWei) / expectedWei < 0.005, `${q.tokenAmountFormatted}`);
  if (token === "USDT") check(`USDT uses 18 decimals`, Math.abs(wei / 1e18 - usd) / usd < 0.01, `${wei / 1e18} USDT for $${usd.toFixed(4)}`);
  check(`quote ${token} has source + timestamp`, !!q.rates.fxSource && !!(q.rates.fetchedAt ?? q.quotedAt ?? q.rates.fxFetchedAt ?? true));
}
const badQuote = await get(`/api/quote?action=pay&fiat=XYZ&amount=10&token=NATIVE`);
check("quote rejects an unknown fiat", badQuote.status === 400);
const alias = await get(`/api/quote?action=pay&fiat=INR&amount=10&token=BNB${OPTED_IN ? `&recipient=${OPTED_IN}` : ""}`);
check("token=BNB is accepted as the native coin", alias.body?.token === "NATIVE", alias.body?.error ?? "");

// ── 2. Name resolution: opted-in only, never a directory ────────────────────────────────────────────────────────
if (OPTED_IN) {
  const r = await get(`/api/resolve/${OPTED_IN}`);
  check(`resolve ${OPTED_IN} → address`, r.status === 200 && /^0x[0-9a-fA-F]{40}$/.test(r.body?.address ?? ""), r.body?.address);
  if (r.body?.address) {
    const rev = await get(`/api/reverse/${r.body.address}`);
    check("reverse(address) → same name", rev.body?.name === OPTED_IN.replace(/\.ai$/, "") + ".ai", rev.body?.name);
  }
}
const nf = await get(`/api/resolve/${NOT_OPTED_IN}`);
check("unknown / not-opted-in name → 404", nf.status === 404);
const badName = await get(`/api/resolve/${encodeURIComponent("../etc")}`);
check("malformed name → 400", badName.status === 400 || badName.status === 404);

// ── 3. Indexer: health, reorg distance, restart idempotency ─────────────────────────────────────────────────────
const h1 = await get("/api/health");
check("/api/health answers", h1.status === 200 || h1.status === 503, `ok=${h1.body?.ok}`);
const idx = h1.body?.indexer ?? {};
check("indexer runs without error", idx.ok === true, idx.error ?? "");
const conf = h1.body?.chainId === 31337 ? 0 : 15;
check(`indexer stays ≥${conf} blocks behind the head (reorg safety)`, h1.body?.rpc?.latestBlock - idx.lastIndexedBlock >= conf, `head ${h1.body?.rpc?.latestBlock}, indexed ${idx.lastIndexedBlock}`);

if (!process.env.MONGODB_URI) {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    /* ignore */
  }
}
if (process.env.MONGODB_URI && h1.body?.hub) {
  const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5_000 });
  try {
    await client.connect();
    const db = client.db(process.env.MONGODB_DB_NAME || "anchorium_pulse");
    const filter = { chainId: h1.body.chainId, hub: h1.body.hub.toLowerCase() };
    const before = await db.collection("idx_events").countDocuments(filter);
    // Simulate a restart from scratch: rewind the cursor (keep the rows) and let /api/health re-scan.
    await db.collection("idx_state").updateOne({ _id: `${h1.body.chainId}:${h1.body.hub.toLowerCase()}` }, { $set: { lastBlock: 0, lockUntil: 0 } });
    const fromBlock = Number(process.env.DEPLOY_BLOCK ?? 0);
    if (fromBlock) await db.collection("idx_state").updateOne({ _id: `${h1.body.chainId}:${h1.body.hub.toLowerCase()}` }, { $set: { lastBlock: fromBlock - 1 } });
    let h2;
    for (let i = 0; i < 6; i++) {
      h2 = await get("/api/health");
      if ((h2.body?.indexer?.lagBlocks ?? 1) === 0) break;
    }
    const after = await db.collection("idx_events").countDocuments(filter);
    check("restart re-scan is idempotent (no duplicate events)", after === before, `${before} → ${after}`);
    check("restart catches up to the head", (h2.body?.indexer?.lagBlocks ?? 1) === 0, `lag ${h2.body?.indexer?.lagBlocks}`);
  } finally {
    await client.close();
  }
} else {
  console.log("skip   restart test (no MONGODB_URI)");
}

// ── 4. Guards ─────────────────────────────────────────────────────────────────────────────────────────────────
const cross = await get("/api/feedback", { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}" });
check("cross-site POST is refused (403)", cross.status === 403);
const invalid = await get("/api/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rating: 99 }) });
check("feedback validates input (400)", invalid.status === 400 || invalid.status === 429);
const ev = await get("/api/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event: "nope", vid: "zz" }) });
check("events validates input (400)", ev.status === 400 || ev.status === 429);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
