#!/usr/bin/env node
// Deletes local Anvil (chainId 31337) Guest Checkout orders from MongoDB Atlas, leaving every other chain untouched.
// Usage (from web/):  npm run db:clean-local          → delete
//                     npm run db:clean-local -- --dry-run  → count only
// Reads MONGODB_URI / MONGODB_DB_NAME from the environment or web/.env.local. Never prints the connection string.
import { MongoClient } from "mongodb";

const LOCAL_CHAIN_ID = 31337;
const dryRun = process.argv.includes("--dry-run");

if (!process.env.MONGODB_URI) {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    /* no .env.local: fall through to the check below */
  }
}
const uri = process.env.MONGODB_URI?.trim();
if (!uri) {
  console.log("MONGODB_URI is not set (env or web/.env.local): nothing to clean, orders are in the local JSON file.");
  process.exit(0);
}
const dbName = process.env.MONGODB_DB_NAME?.trim() || "anchorium_pulse";

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5_000, appName: "anchorium-pulse-db-clean" });
try {
  await client.connect();
  const orders = client.db(dbName).collection("guest_orders");
  const filter = { chainId: LOCAL_CHAIN_ID };
  const before = await orders.countDocuments(filter);
  const others = await orders.countDocuments({ chainId: { $ne: LOCAL_CHAIN_ID } });
  if (dryRun) {
    console.log(`guest_orders: ${before} local (31337) order(s) would be deleted; ${others} order(s) on other chains kept.`);
  } else {
    const { deletedCount } = await orders.deleteMany(filter);
    console.log(`guest_orders: deleted ${deletedCount} local (31337) order(s); ${others} order(s) on other chains kept.`);
  }
} catch (error) {
  // Driver messages name hosts at most, never credentials; the URI itself is not echoed.
  console.error(`db:clean-local failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = 1;
} finally {
  await client.close().catch(() => undefined);
}
