#!/usr/bin/env node
/**
 * One-off copy of the app's records from MongoDB Atlas to Cloudflare D1 (2026-12-02). MongoDB is left untouched as a
 * backup. Copies the BSC mainnet (chain 56) rows of: users, funnel, feedback, client_errors, testers, upi_payees,
 * upi_claims. Local-chain test data (Anvil 31337 guest orders) is not copied.
 *
 *   npm i --no-save mongodb@7.9.0
 *   node scripts/with-env.mjs .env.local -- node scripts/migrate-mongo-to-d1.mjs <out.sql>
 *   npx wrangler d1 execute anchorium-pulse --remote --file <out.sql>
 *
 * The SQL file holds account ids and wallet addresses: write it outside the repo and delete it afterwards.
 * Statements are INSERT OR IGNORE, so running it twice changes nothing. Prints counts only, never values.
 */
import { writeFileSync } from "node:fs";

const out = process.argv[2];
if (!out || !process.env.MONGODB_URI) {
  console.error("usage: node scripts/with-env.mjs .env.local -- node scripts/migrate-mongo-to-d1.mjs <out.sql>");
  process.exit(2);
}
const { MongoClient } = await import("mongodb");
const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8_000 });
await client.connect();
const db = client.db(process.env.MONGODB_DB_NAME || "anchorium_pulse");

const sql = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const ms = (d) => (d instanceof Date ? d.getTime() : typeof d === "number" ? d : Date.now());
const lines = [];
const counts = {};
const add = (table, cols, vals) => {
  lines.push(`INSERT OR IGNORE INTO ${table} (${cols.join(", ")}) VALUES (${vals.map(sql).join(", ")});`);
  counts[table] = (counts[table] ?? 0) + 1;
};

for (const u of await db.collection("users").find({}).toArray()) {
  add("users", ["provider", "provider_account_id", "wallet_address", "created_at", "last_seen_at"], [u.provider, u.providerAccountId, u.walletAddress ?? null, ms(u.createdAt), ms(u.lastSeenAt)]);
}
for (const f of await db.collection("funnel").find({ chainId: 56 }).toArray()) {
  add("funnel", ["id", "chain_id", "event", "address", "vid", "ref", "path", "at"], [String(f._id), 56, f.event, f.address ?? null, f.vid ?? null, f.ref ?? null, f.path ?? null, ms(f.at)]);
}
for (const f of await db.collection("feedback").find({ chainId: 56 }).toArray()) {
  add("feedback", ["chain_id", "address", "rating", "confused", "would_use", "tx_hash", "ref", "at"], [56, f.address ?? null, f.rating, f.confused ?? "", f.wouldUse, f.txHash ?? null, f.ref ?? null, ms(f.at)]);
}
for (const e of await db.collection("client_errors").find({ chainId: 56 }).toArray()) {
  add("client_errors", ["chain_id", "message", "source", "path", "vid", "commit_sha", "at"], [56, e.message, e.source ?? null, e.path, e.vid ?? null, e.commit ?? null, ms(e.at)]);
}
for (const t of await db.collection("testers").find({ chainId: 56 }).toArray()) {
  add("testers", ["id", "chain_id", "name", "address", "approved", "at"], [String(t._id), 56, t.name, t.address, t.approved ? 1 : 0, ms(t.at)]);
}
for (const p of await db.collection("upi_payees").find({ chainId: 56 }).toArray()) {
  add("upi_payees", ["id", "chain_id", "address", "vpa", "name", "consent_at", "updated_at"], [String(p._id), 56, p.address, p.vpa, p.name, ms(p.consentAt), ms(p.updatedAt)]);
}
for (const c of await db.collection("upi_claims").find({ chainId: 56 }).toArray()) {
  add("upi_claims", ["chain_id", "payee", "payer", "amount_inr", "note", "ref", "status", "at"], [56, c.payee, c.payer ?? null, c.amountInr, c.note ?? "", c.ref ?? null, "payer_confirmed", ms(c.at)]);
}
await client.close();

writeFileSync(out, lines.join("\n") + "\n");
console.log(`migrate: wrote ${lines.length} statements to ${out}:`, Object.entries(counts).map(([t, n]) => `${t} ${n}`).join(", ") || "nothing to copy");
