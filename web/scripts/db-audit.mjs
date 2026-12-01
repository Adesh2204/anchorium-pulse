#!/usr/bin/env node
/**
 * Lists test data in the Anchorium Pulse database: per collection, how many documents match a "came from testing"
 * filter, and the exact filter. Read-only by default.
 *
 *   node scripts/with-env.mjs ../dev.vars -- node scripts/db-audit.mjs            # list only (safe)
 *   node scripts/with-env.mjs ../dev.vars -- node scripts/db-audit.mjs --delete --confirm=anchorium_pulse
 *
 * Deleting needs BOTH --delete and --confirm=<exact database name>. Run it only after the team has reviewed the list.
 *
 * "Test data" means:
 * - anything written by our own wallets (TEAM_WALLETS, comma-separated, required for those filters),
 * - anything recorded on a chain other than BSC mainnet (56): Anvil 31337 and testnet 97 rows,
 * - Guest Checkout orders (the feature is off on mainnet; every existing order is a demo order),
 * - rate-limit counters (short-lived by design; they expire on their own via a TTL index).
 * It never touches upi_payees / upi_claims of real users, and never prints the connection string or document contents.
 */
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI?.trim();
const dbName = process.env.MONGODB_DB_NAME?.trim() || "anchorium_pulse";
const args = new Set(process.argv.slice(2));
const confirm = process.argv.find((a) => a.startsWith("--confirm="))?.split("=")[1];
const doDelete = args.has("--delete");

if (!uri) {
  console.error("db-audit: MONGODB_URI is not set.");
  process.exit(1);
}
if (!/^anchorium_pulse(_[a-z0-9]+)?$/.test(dbName)) {
  console.error(`db-audit: refusing database "${dbName}" (expected anchorium_pulse or anchorium_pulse_<suffix>).`);
  process.exit(1);
}
if (doDelete && confirm !== dbName) {
  console.error(`db-audit: --delete also needs --confirm=${dbName}. Nothing was deleted.`);
  process.exit(1);
}

const team = (process.env.TEAM_WALLETS ?? "")
  .split(",")
  .map((a) => a.trim().toLowerCase())
  .filter((a) => /^0x[0-9a-f]{40}$/.test(a));
const MAINNET = 56;
const notMainnet = { chainId: { $exists: true, $ne: MAINNET } };
const or = (...clauses) => ({ $or: clauses.filter(Boolean) });
const teamIn = (field) => (team.length ? { [field]: { $in: team } } : null);

/** [collection, why, filter]. A filter that needs TEAM_WALLETS only checks the chain when the list is empty. */
const RULES = [
  ["users", "team wallets' sign-in records", teamIn("walletAddress")],
  ["funnel", "team wallets, or non-mainnet chains", or(teamIn("address"), notMainnet)],
  ["feedback", "team wallets, or non-mainnet chains", or(teamIn("address"), notMainnet)],
  ["testers", "team wallets", or(teamIn("address"), teamIn("wallet"))],
  ["client_errors", "errors recorded on non-mainnet chains", notMainnet],
  ["idx_events", "indexer rows for non-mainnet chains (chain 97 / 31337)", notMainnet],
  ["idx_state", "indexer cursors for non-mainnet chains", notMainnet],
  ["guest_orders", "Guest Checkout demo orders (feature is off on mainnet)", {}],
  ["rate_limits", "rate-limit counters (expire on their own)", {}],
  ["upi_claims", "UPI notes recorded on non-mainnet chains, or left by team wallets", or(teamIn("payer"), teamIn("payee"), notMainnet)],
  ["upi_payees", "UPI IDs on non-mainnet chains, or owned by team wallets", or(teamIn("address"), notMainnet)],
];

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
try {
  await client.connect();
  const db = client.db(dbName);
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  console.log(`db-audit: database=${dbName} teamWallets=${team.length} mode=${doDelete ? "DELETE" : "list only"}\n`);
  if (!team.length) console.log("  note: TEAM_WALLETS is empty, so only the chain-based filters apply.\n");

  let total = 0;
  for (const [name, why, filter] of RULES) {
    if (!filter || (filter.$or && filter.$or.length === 0)) {
      console.log(`- ${name}: skipped (needs TEAM_WALLETS)`);
      continue;
    }
    if (!existing.has(name)) {
      console.log(`- ${name}: collection not present`);
      continue;
    }
    const col = db.collection(name);
    const [all, hits] = await Promise.all([col.estimatedDocumentCount(), col.countDocuments(filter)]);
    total += hits;
    console.log(`- ${name}: ${hits} of ${all} match (${why})`);
    console.log(`    filter: ${JSON.stringify(filter)}`);
    if (doDelete && hits > 0) {
      const { deletedCount } = await col.deleteMany(filter);
      console.log(`    DELETED ${deletedCount}`);
    }
  }
  const others = [...existing].filter((n) => !RULES.some(([r]) => r === n));
  if (others.length) console.log(`\nOther collections (not audited): ${others.join(", ")}`);
  console.log(`\n${doDelete ? "Deleted" : "Would delete"} ${total} document(s) in total.`);
} finally {
  await client.close();
}
