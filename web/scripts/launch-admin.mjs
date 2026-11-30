#!/usr/bin/env node
// Launch-day admin for the team (never exposed over HTTP). Reads MONGODB_URI / MONGODB_DB_NAME from the environment or
// web/.env.local and never prints the connection string.
//
//   npm run launch -- report  [--chain 56]      real users, funnel, feedback summary (team wallets excluded)
//   npm run launch -- testers [--chain 56]      list Early testers wall requests
//   npm run launch -- approve <name.ai> [--chain 56]   show a tester's name (after they confirmed consent to you)
//   npm run launch -- remove  <name.ai> [--chain 56]   take a name off the wall
//   npm run launch -- errors  [--chain 56]      latest client errors
import { MongoClient } from "mongodb";

const args = process.argv.slice(2);
const cmd = args[0] ?? "report";
const chainArg = args.indexOf("--chain");
const chainId = chainArg >= 0 ? Number(args[chainArg + 1]) : 56;
const name = args[1] && !args[1].startsWith("--") ? args[1].toLowerCase().replace(/\.ai$/, "") : null;

if (!process.env.MONGODB_URI) {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    /* fall through */
  }
}
const uri = process.env.MONGODB_URI?.trim();
if (!uri) {
  console.error("MONGODB_URI is not set (env or web/.env.local).");
  process.exit(1);
}
const dbName = process.env.MONGODB_DB_NAME?.trim() || "anchorium_pulse";
const team = new Set((process.env.TEAM_WALLETS ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean));

const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5_000, appName: "anchorium-pulse-launch-admin" });
try {
  await client.connect();
  const db = client.db(dbName);
  console.log(`db=${dbName} chain=${chainId} teamWallets=${team.size}`);
  if (cmd === "report") {
    const users = await db.collection("idx_events").find({ chainId, name: "UserFirstSeen" }).toArray();
    const real = users.filter((u) => !team.has(String(u.args?.user)));
    const actions = await db.collection("idx_events").countDocuments({ chainId, name: { $in: ["PaymentSent", "EscrowCreated", "EscrowReleased", "SplitCreated", "SplitSharePaid", "ProfileActivated"] }, parties: { $nin: [...team] } });
    console.log(`\nReal unique on-chain users (team excluded): ${real.length}`);
    for (const u of real) console.log(`  ${u.args.user}  first seen ${new Date(u.at * 1000).toISOString()}  tx ${u.txHash}`);
    console.log(`Actions by non-team wallets: ${actions}`);
    const funnel = await db.collection("funnel").aggregate([{ $match: { chainId, address: { $nin: [...team] } } }, { $group: { _id: "$event", n: { $sum: 1 } } }]).toArray();
    console.log("\nFunnel (distinct wallets or browsers):");
    for (const step of ["visit", "wallet_connected", "right_chain", "has_agent_id", "claim_started", "claim_completed", "profile_activated", "first_tx_sent", "shared_link", "feedback_sent"]) {
      console.log(`  ${step.padEnd(18)} ${funnel.find((f) => f._id === step)?.n ?? 0}`);
    }
    const refs = await db.collection("funnel").aggregate([{ $match: { chainId, event: "visit", ref: { $ne: null } } }, { $group: { _id: "$ref", n: { $sum: 1 } } }, { $sort: { n: -1 } }]).toArray();
    if (refs.length) console.log(`\nInvites: ${refs.map((r) => `${r._id}.ai → ${r.n}`).join(", ")}`);
    const fb = await db.collection("feedback").find({ chainId }).sort({ at: -1 }).toArray();
    const avg = fb.length ? (fb.reduce((s, f) => s + f.rating, 0) / fb.length).toFixed(1) : "-";
    console.log(`\nFeedback: ${fb.length} (avg ${avg}/5; would use: yes ${fb.filter((f) => f.wouldUse === "yes").length}, maybe ${fb.filter((f) => f.wouldUse === "maybe").length}, no ${fb.filter((f) => f.wouldUse === "no").length})`);
    for (const f of fb.slice(0, 15)) if (f.confused) console.log(`  [${f.rating}/5] ${f.confused.replace(/\s+/g, " ").slice(0, 160)}`);
  } else if (cmd === "testers") {
    for (const t of await db.collection("testers").find({ chainId }).toArray()) console.log(`${t.approved ? "SHOWN  " : "pending"} ${t.name} ${t.address}`);
  } else if (cmd === "approve" || cmd === "remove") {
    if (!name) throw new Error(`usage: npm run launch -- ${cmd} <name.ai>`);
    const r = await db.collection("testers").updateOne({ _id: `${chainId}:${name}` }, { $set: { approved: cmd === "approve" } });
    console.log(r.matchedCount ? `${name}.ai ${cmd === "approve" ? "is now shown" : "is hidden"} on the wall.` : `${name}.ai has no wall request on chain ${chainId}.`);
  } else if (cmd === "errors") {
    for (const e of await db.collection("client_errors").find({ chainId }).sort({ at: -1 }).limit(30).toArray()) console.log(`${e.at.toISOString()} ${e.commit} ${e.path} ${e.message.slice(0, 140)}`);
  } else {
    console.error(`unknown command ${cmd}`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`launch admin failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = 1;
} finally {
  await client.close();
}
