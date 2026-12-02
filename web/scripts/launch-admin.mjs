#!/usr/bin/env node
// Launch-day admin for the team (never exposed over HTTP). Reads the production D1 database through wrangler, so it
// needs the same Cloudflare login as `npm run deploy`. Prints no secrets.
//
//   npm run launch -- report              real users, funnel, feedback summary (TEAM_WALLETS env excluded)
//   npm run launch -- testers             list Early testers wall requests
//   npm run launch -- approve <name.ai>   show a tester's name (after they confirmed consent to you)
//   npm run launch -- remove  <name.ai>   take a name off the wall
//   npm run launch -- errors              latest browser errors
//   npm run launch -- orders              latest guest orders and payment links
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const cmd = args[0] ?? "report";
const name = args[1] && !args[1].startsWith("--") ? args[1].toLowerCase().replace(/\.ai$/, "") : null;
const chainId = 56;
const team = new Set((process.env.TEAM_WALLETS ?? "").split(",").map((a) => a.trim().toLowerCase()).filter((a) => /^0x[0-9a-f]{40}$/.test(a)));

/** Runs one SQL statement on the remote D1 database and returns its rows. */
function q(sql) {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "anchorium-pulse", "--remote", "--json", "--command", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const parsed = JSON.parse(out);
  return parsed[0]?.results ?? [];
}
const esc = (s) => String(s).replace(/'/g, "''");

if (cmd === "report") {
  const users = q(`SELECT args, at FROM idx_events WHERE chain_id = ${chainId} AND name = 'UserFirstSeen'`).map((r) => ({ user: JSON.parse(r.args).user, at: r.at }));
  const real = users.filter((u) => !team.has(u.user));
  const day = Date.now() / 1000 - 86_400;
  console.log(`On-chain users: ${real.length} real (${users.length - real.length} team), ${real.filter((u) => u.at >= day).length} in the last 24 h`);
  const signIns = q("SELECT provider, count(*) AS n FROM users GROUP BY provider");
  console.log(`Sign-in accounts: ${signIns.map((r) => `${r.provider} ${r.n}`).join(", ") || "none"}`);
  const funnel = q(`SELECT event, address FROM funnel WHERE chain_id = ${chainId}`);
  const counts = {};
  for (const r of funnel) if (!(r.address && team.has(r.address))) counts[r.event] = (counts[r.event] ?? 0) + 1;
  console.log("Funnel:", Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(" · ") || "empty");
  const refs = q(`SELECT ref, count(*) AS n FROM funnel WHERE chain_id = ${chainId} AND event = 'visit' AND ref IS NOT NULL GROUP BY ref ORDER BY n DESC`);
  if (refs.length) console.log("Invite refs:", refs.map((r) => `${r.ref} ${r.n}`).join(" · "));
  const fb = q(`SELECT rating, would_use, confused FROM feedback WHERE chain_id = ${chainId} ORDER BY at DESC`);
  if (fb.length) {
    const avg = fb.reduce((s, f) => s + f.rating, 0) / fb.length;
    console.log(`Feedback: ${fb.length} answers, average ${avg.toFixed(1)}/5, would use: ${["yes", "maybe", "no"].map((w) => `${w} ${fb.filter((f) => f.would_use === w).length}`).join(" ")}`);
    for (const f of fb.filter((f) => f.confused).slice(0, 10)) console.log(`  - ${f.confused.slice(0, 160)}`);
  } else console.log("Feedback: none yet");
} else if (cmd === "testers") {
  for (const t of q(`SELECT name, address, approved FROM testers WHERE chain_id = ${chainId} ORDER BY at`)) console.log(`${t.approved ? "SHOWN  " : "pending"} ${t.name} ${t.address}`);
} else if (cmd === "approve" || cmd === "remove") {
  if (!name || !/^[a-z0-9-]{1,63}$/.test(name)) {
    console.error("usage: npm run launch -- approve|remove <name>.ai");
    process.exit(2);
  }
  q(`UPDATE testers SET approved = ${cmd === "approve" ? 1 : 0} WHERE id = '${chainId}:${esc(name)}'`);
  const [row] = q(`SELECT approved FROM testers WHERE id = '${chainId}:${esc(name)}'`);
  console.log(row ? `${name}.ai ${row.approved ? "is now shown" : "is hidden"} on the wall.` : `${name}.ai has no wall request.`);
} else if (cmd === "errors") {
  for (const e of q(`SELECT at, commit_sha, path, message FROM client_errors WHERE chain_id = ${chainId} ORDER BY at DESC LIMIT 30`)) {
    console.log(`${new Date(e.at).toISOString()} ${e.commit_sha} ${e.path} ${String(e.message).slice(0, 140)}`);
  }
} else if (cmd === "orders") {
  try {
    for (const o of q("SELECT id, status, amount_inr_paise, created_at FROM guest_orders ORDER BY created_at DESC LIMIT 20")) {
      console.log(`${new Date(o.created_at).toISOString()} ${o.id} ${o.status} ₹${(o.amount_inr_paise / 100).toFixed(2)}`);
    }
    for (const l of q("SELECT id, status, fiat, amount_minor, created_at FROM pay_links ORDER BY created_at DESC LIMIT 20")) {
      console.log(`${new Date(l.created_at).toISOString()} link ${l.id} ${l.status} ${l.fiat} ${(l.amount_minor / 100).toFixed(2)}`);
    }
  } catch {
    console.log("No payment links or guest orders yet.");
  }
} else {
  console.error(`unknown command "${cmd}". Try: report, testers, approve, remove, errors, orders`);
  process.exit(2);
}
