#!/usr/bin/env node
/**
 * Creates every MongoDB index the app needs. Safe to run any number of times: createIndex is a no-op when an index with
 * the same keys and options already exists. It never drops or modifies data.
 *
 *   node scripts/with-env.mjs ../dev.vars -- node scripts/db-setup.mjs
 *   npm run db:setup            (reads MONGODB_URI / MONGODB_DB_NAME from the environment)
 *
 * Guard rails:
 * - Touches only the database named by MONGODB_DB_NAME (default "anchorium_pulse"); the cluster may hold other projects.
 * - Refuses any database name that isn't anchorium_pulse or anchorium_pulse_<suffix>.
 * - Prints collection and index names only, never the connection string.
 */
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI?.trim();
const dbName = process.env.MONGODB_DB_NAME?.trim() || "anchorium_pulse";

if (!uri) {
  console.error("db-setup: MONGODB_URI is not set.");
  process.exit(1);
}
if (uri.includes("<db_password>") || uri.includes("<password>")) {
  console.error("db-setup: MONGODB_URI still contains a <password> placeholder. Fill it in first.");
  process.exit(1);
}
if (!/^anchorium_pulse(_[a-z0-9]+)?$/.test(dbName)) {
  console.error(`db-setup: refusing to touch database "${dbName}" (expected anchorium_pulse or anchorium_pulse_<suffix>).`);
  process.exit(1);
}

/** [collection, keys, options] — options.name keeps names stable so re-runs match existing indexes. */
const INDEXES = [
  // Sign-in records (one per provider account). See src/lib/users.server.ts.
  ["users", { provider: 1, providerAccountId: 1 }, { unique: true, name: "provider_account_unique" }],
  ["users", { walletAddress: 1 }, { name: "walletAddress", partialFilterExpression: { walletAddress: { $type: "string" } } }],

  // Event indexer (src/lib/indexer.server.ts). Rows are keyed by `txHash:logIndex` in _id, so re-scans are idempotent.
  ["idx_events", { chainId: 1, hub: 1, parties: 1, block: -1 }, { name: "chain_hub_parties_block" }],
  ["idx_events", { chainId: 1, hub: 1, name: 1, block: -1 }, { name: "chain_hub_name_block" }],
  ["idx_events", { chainId: 1, hub: 1, "args.id": 1 }, { name: "chain_hub_argsid" }],

  // Guest Checkout orders (src/lib/orderStore.ts).
  ["guest_orders", { orderId: 1 }, { unique: true, name: "orderId_unique" }],
  ["guest_orders", { chainId: 1, createdAt: -1 }, { name: "chain_createdAt" }],
  ["guest_orders", { chainId: 1, escrowId: 1 }, { sparse: true, name: "chain_escrowId" }],
  ["guest_orders", { instance: 1, escrowId: 1 }, { unique: true, partialFilterExpression: { escrowId: { $exists: true } }, name: "instance_escrowId_unique" }],

  // Funnel, feedback, testers wall and client errors (src/app/api/*).
  ["funnel", { chainId: 1, event: 1 }, { name: "chain_event" }],
  ["feedback", { chainId: 1, at: -1 }, { name: "chain_at" }],
  ["testers", { chainId: 1, approved: 1 }, { name: "chain_approved" }],
  ["client_errors", { chainId: 1, at: -1 }, { name: "chain_at" }],

  // Rate-limit counters expire on their own (src/lib/guard.server.ts).
  ["rate_limits", { expiresAt: 1 }, { expireAfterSeconds: 0, name: "expiresAt_ttl" }],
];

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000, appName: "anchorium-pulse-db-setup" });
try {
  await client.connect();
  const db = client.db(dbName);
  console.log(`db-setup: database "${dbName}"`);
  let failed = 0;
  for (const [name, keys, options] of INDEXES) {
    try {
      const created = await db.collection(name).createIndex(keys, options);
      console.log(`  ✓ ${name}.${created}`);
    } catch (error) {
      failed++;
      // A same-keys index with a different name/options already exists: report it, don't touch it.
      console.log(`  ! ${name}.${options.name}: ${error instanceof Error ? error.message.split("\n")[0] : "failed"}`);
    }
  }
  console.log(failed ? `db-setup: done with ${failed} warning(s).` : "db-setup: all indexes in place.");
  process.exitCode = failed ? 1 : 0;
} catch (error) {
  console.error(`db-setup: could not connect (${error instanceof Error ? error.name : "error"}). Check the password and Atlas Network Access.`);
  process.exitCode = 1;
} finally {
  await client.close().catch(() => undefined);
}
