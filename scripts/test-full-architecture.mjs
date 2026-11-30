#!/usr/bin/env node
// Anchorium Pulse: full architecture check (all six nodes, seven-coin settlement, the three verified merchants and
// connected crypto websites, plus the Guest Checkout E2E) on local Anvil, chainId 31337.
// Zero real money: every transaction goes to the local chain via eth_sendTransaction / personal_sign from Anvil's
// unlocked dev accounts, so no private key is read, typed or needed.
//
// Prerequisites:   terminal 1: anvil
//                  terminal 2: ./contracts/script/local-dev.sh && cd web && npm run dev
// Then:            node scripts/test-full-architecture.mjs
//
// Flags:  --base URL          web app origin (default http://localhost:3000)
//         --skip-forge        skip `forge test`        --skip-build    skip `npm run build` + tsc
//         --skip-browser      skip the headless Chrome page sweep
//         --expect-storage S  require GET /api/config orderStorage to be S (mongodb | local-file)
//         --no-time-travel    skip the refund path (it advances Anvil's clock by ~2 hours)
//         --sponsor priya     sponsor the E2E order as priya.ai (by default a spare Anvil account gets a mock
//                             Agent ID, so priya.ai's first release to chai.ai stays fresh for the browser demo)
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join, resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WEB = join(ROOT, "web");
const SKILL = join(ROOT, "skill", "anchorium-pulse");
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const BASE = String(opt("--base", process.env.ANCHORIUM_BASE_URL ?? "http://localhost:3000")).replace(/\/+$/, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// viem comes from web/node_modules (no extra install at the repo root).
let viem;
try {
  const mod = await import(pathToFileURL(createRequire(join(WEB, "package.json")).resolve("viem")).href);
  viem = typeof mod.createPublicClient === "function" ? mod : mod.default;
} catch {
  console.error("viem not found. Run `npm install` in web/ first.");
  process.exit(1);
}
const { createPublicClient, createWalletClient, decodeFunctionData, defineChain, encodeFunctionData, erc20Abi, getAddress, http, parseAbi, parseEventLogs } = viem;
// viem/accounts derives Anvil's public dev keys for the secrets scan (they hold test coins on local chains only).
let viemAccounts = null;
try {
  viemAccounts = await import(pathToFileURL(createRequire(join(WEB, "package.json")).resolve("viem/accounts")).href);
} catch {
  /* the secrets scan then whitelists nothing */
}

// ───────────────────────────── results ─────────────────────────────

const NODES = {
  pre: "0 Preflight",
  n1: "1 User + AI agent",
  n2: "2 Skill (SKILL.md + encode.mjs)",
  n3: "3 Wallet execution",
  n4: "4 AgentPayHub contract",
  n5: "5 Agent ID (Option A) + price feed",
  n6: "6 Receipts + trust score",
  coins: "7 Seven-coin settlement",
  market: "8 Merchants + connected sites",
  e2e: "E2E Guest Checkout",
  priv: "Privacy + bad input",
  ui: "Build + pages",
  hyg: "Hygiene",
};
const results = [];
function check(node, name, ok, detail = "") {
  results.push({ node, name, ok: !!ok, detail: String(detail ?? "") });
  console.log(`${ok ? "  PASS" : "  FAIL"}  ${name}${detail ? `  ·  ${detail}` : ""}`);
  return !!ok;
}
function section(title) {
  console.log(`\n── ${title}`);
}
async function guard(node, name, fn) {
  try {
    await fn();
  } catch (error) {
    check(node, name, false, explain(error));
  }
}

// ───────────────────────────── config + chain ─────────────────────────────

const depFile = join(ROOT, "contracts", "deployments", "31337.json");
if (!existsSync(depFile)) {
  console.error("contracts/deployments/31337.json is missing. Start `anvil`, then run ./contracts/script/local-dev.sh");
  process.exit(1);
}
const dep = JSON.parse(readFileSync(depFile, "utf8"));
const hubAbi = JSON.parse(readFileSync(join(ROOT, "contracts", "abi", "AgentPayHub.json"), "utf8"));
const mockAgentAbi = parseAbi(["function mint(address to, string handle) returns (uint256)", "function handleOf(address owner) view returns (string)"]);
const mockUsdtAbi = parseAbi(["function mint(address to, uint256 amount)"]);
const mockFeedAbi = parseAbi(["function answer() view returns (int256)", "function setAnswer(int256 answer_)"]);
const RPC = dep.rpcUrl ?? "http://127.0.0.1:8545";
const HUB = getAddress(dep.AgentPayHub);
const USDT = getAddress(dep.usdt);
const AGENT = getAddress(dep.agentId);
const FEED = dep.nativeUsdFeed ? getAddress(dep.nativeUsdFeed) : null;
const roleAccount = (handle) => dep.testAccounts?.find((a) => a.handle === handle) ?? null;
const MERCHANT = roleAccount(dep.demoMerchant ?? "chai");
const PRIYA = roleAccount(dep.demoSponsor ?? "priya");
const RAVI = roleAccount("ravi");
const CLOUDNODE = roleAccount("cloudnode");
const GLOBALPASS = roleAccount("globalpass");
if (!MERCHANT || !PRIYA || !RAVI || !CLOUDNODE || !GLOBALPASS) {
  console.error("31337.json lacks the chai / priya / ravi / cloudnode / globalpass roles. Re-run ./contracts/script/local-dev.sh");
  process.exit(1);
}
const chai = getAddress(MERCHANT.address);
const priya = getAddress(PRIYA.address);
const ravi = getAddress(RAVI.address);
const cloudnode = getAddress(CLOUDNODE.address);
const globalpass = getAddress(GLOBALPASS.address);

const chain = defineChain({ id: 31337, name: "Anvil", nativeCurrency: { name: "Test coin", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
const wallet = createWalletClient({ chain, transport: http(RPC) });
const read = (functionName, args = []) => pub.readContract({ address: HUB, abi: hubAbi, functionName, args });
const usdtBalance = (who) => pub.readContract({ address: USDT, abi: erc20Abi, functionName: "balanceOf", args: [who] });
const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
const E18 = 10n ** 18n;
const ZERO = "0x0000000000000000000000000000000000000000";

// The seven settlement coins (web/src/lib/coins.ts) and their mock tokens from local-dev.sh.
const COIN_LIST = ["USDT", "NATIVE", "USDC", "BTC", "SOL", "NEAR", "ETH"];
const COIN_DECIMALS = { USDT: 2, NATIVE: 4, USDC: 2, BTC: 6, SOL: 4, NEAR: 2, ETH: 4 };
const coinLabel = (coin) => (coin === "NATIVE" ? "Native" : coin);
const TOKENS = Object.fromEntries(Object.entries(dep.tokens ?? { NATIVE: ZERO, USDT: dep.usdt }).map(([k, v]) => [k, getAddress(v)]));
const coinBalance = (coin, who) =>
  coin === "NATIVE" ? pub.getBalance({ address: who }) : pub.readContract({ address: TOKENS[coin], abi: erc20Abi, functionName: "balanceOf", args: [who] });
// The named demo roles (chai, priya, ravi, cloudnode, globalpass) never act as the test sponsor.
const RESERVED = new Set((dep.testAccounts ?? []).map((a) => a.address.toLowerCase()));
// Spare test sponsors are topped up to these mock balances (the same sizes local-dev.sh mints).
const MOCK_TOPUP = { USDT: 1_000n * E18, USDC: 10_000n * E18, BTC: 2n * E18, SOL: 500n * E18, NEAR: 20_000n * E18, ETH: 30n * E18 };

function explain(error) {
  let e = error;
  for (let i = 0; i < 10 && e; i++) {
    const data = typeof e.data === "string" ? e.data : e.data?.data;
    if (typeof data === "string" && data.startsWith("0x") && data.length >= 10) {
      try {
        return `reverted: ${viem.decodeErrorResult({ abi: [...hubAbi, ...erc20Abi], data }).errorName}`;
      } catch {
        /* keep walking */
      }
    }
    e = e.cause;
  }
  return (error?.shortMessage ?? error?.message ?? String(error)).split("\n")[0].slice(0, 220);
}

async function send(from, { to, data, value = 0n }) {
  await pub.call({ account: from, to, data, value }); // readable revert reasons first
  const hash = await wallet.sendTransaction({ account: from, to, data, value, chain });
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`transaction reverted: ${hash}`);
  return receipt;
}

async function chainNow() {
  const block = await pub.getBlock({ blockTag: "latest" });
  return Math.max(Math.floor(Date.now() / 1000), Number(block.timestamp));
}

// Same texts as web/src/lib/orders-shared.ts (the signed formats are part of the API contract).
function bindMessage({ orderId, escrowId, sponsor, payoutNote }) {
  return [
    "Anchorium Pulse: bind sponsored escrow",
    `Order: ${orderId}`,
    `Escrow: #${escrowId}`,
    `Sponsor: ${sponsor.toLowerCase()}`,
    `Payout note: ${payoutNote || "(none)"}`,
    "Your Agent ID handle and this note are shown only to this order's buyer.",
    "Signing is free and moves no funds.",
  ].join("\n");
}
function accessMessage(address, expires) {
  return [
    "Anchorium Pulse: Sponsor Desk access",
    `Wallet: ${address.toLowerCase()}`,
    `Valid until: ${expires}`,
    "Lets this browser read the private details of orders this wallet sponsors.",
    "Signing is free and moves no funds.",
  ].join("\n");
}

// ───────────────────────────── HTTP ─────────────────────────────

// While a blocking child process (forge, the dry run) holds the event loop, a pooled keep-alive socket can go stale
// and the next request dies before it reaches the server. Retry once on such transport errors, never on an HTTP status.
const STALE_SOCKET = new Set(["UND_ERR_SOCKET", "UND_ERR_CLOSED", "ECONNRESET", "EPIPE"]);
async function fetchRetry(url, init = {}) {
  try {
    return await fetch(url, init);
  } catch (error) {
    const idempotent = ["GET", "HEAD"].includes((init.method ?? "GET").toUpperCase());
    if (!(error instanceof TypeError) || (!idempotent && !STALE_SOCKET.has(error.cause?.code))) throw error;
    await sleep(200);
    return fetch(url, init);
  }
}

async function api(path, init = {}) {
  const headers = { ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) };
  const res = await fetchRetry(`${BASE}${path}`, { redirect: "manual", ...init, headers });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* HTML */
  }
  return { status: res.status, json, text, type: res.headers.get("content-type") ?? "" };
}
const post = (path, body, headers = {}) => api(path, { method: "POST", body: JSON.stringify(body), headers });

async function fetchPng(path) {
  const res = await fetchRetry(`${BASE}${path}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const png = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return { status: res.status, type: res.headers.get("content-type") ?? "", bytes: buf.length, png };
}

/** Server-rendered markup minus <script> blocks (the RSC payload carries config, not rendered content). */
const visibleHtml = (html) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
const trustOnPayPage = (html) => {
  const m = /Trust (?:<!-- -->)?(\d+)/.exec(visibleHtml(html));
  return m ? Number(m[1]) : null;
};

function findBin(name) {
  const which = spawnSync("which", [name], { encoding: "utf8" });
  if (which.status === 0 && which.stdout.trim()) return which.stdout.trim();
  const foundry = join(homedir(), ".foundry", "bin", name);
  return existsSync(foundry) ? foundry : null;
}

const tmp = mkdtempSync(join(tmpdir(), "anchorium-arch-"));
/**
 * Branding rule (launch prompt §3.7): "Binance", "BNB" and "UPI" never name or brand our product. Plain facts are
 * allowed: "works with the Binance App / Binance Wallet", "on BNB Smart Chain / BNB Chain", an amount in BNB / tBNB,
 * and the official hackathon hashtag. UPI is never allowed.
 */
const FACTUAL = /\bBinance (?:App|Wallet)\b|\bBNB(?: Smart)? Chain(?: Testnet)?\b|\b\d[\d.,]*\s?t?BNB\b|\btBNB\b|#?BinanceWalletHackathon|binanceChainId|binance-(?:skills-hub|web3|agentic-wallet)|web3\.binance\.com|binance\/binance-skills-hub/g;
const RESTRICTED = { test: (text) => /\bUPI\b/.test(text) || /\bBNB\b|binance/i.test(String(text).replace(FACTUAL, "")) };
const ORDER_RE = /^AP-\d{4,6}$/;
const LIFECYCLE = "ESCROW_LOCKED → PAYMENT_REPORTED → COMPLETED";
const weiText = (wei, coin) => `${(Number(wei) / 1e18).toLocaleString("en-US", { maximumFractionDigits: (COIN_DECIMALS[coin] ?? 4) + 2 })} ${coinLabel(coin)}`;

// ───────────────────────────── order store (read-only checks) ─────────────────────────────

/** web/.env.local as a plain object: never copied into process.env, never printed. */
function readEnvLocal() {
  try {
    return parseEnv(readFileSync(join(WEB, ".env.local"), "utf8"));
  } catch {
    return {};
  }
}
/** Error text without connection strings or user:password@ parts. */
const scrub = (text) =>
  String(text ?? "")
    .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "mongodb://<redacted>")
    .replace(/\/\/[^\s/@]+@/g, "//<redacted>@")
    .slice(0, 200);
let mongo = null; // { client, db, dbName }
async function mongoDb() {
  if (mongo) return mongo.db;
  const local = readEnvLocal();
  // Same precedence as Next.js: real environment variables first, then web/.env.local.
  const uri = process.env.MONGODB_URI?.trim() || local.MONGODB_URI?.trim();
  const dbName = process.env.MONGODB_DB_NAME?.trim() || local.MONGODB_DB_NAME?.trim() || "anchorium_pulse";
  if (!uri) throw new Error("MONGODB_URI isn't set for this script, but the server reports MongoDB storage");
  let MongoClient;
  try {
    ({ MongoClient } = await import(pathToFileURL(createRequire(join(WEB, "package.json")).resolve("mongodb")).href));
  } catch {
    throw new Error("the mongodb driver isn't installed in web/node_modules");
  }
  try {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000 });
    await client.connect();
    mongo = { client, db: client.db(dbName), dbName };
    return mongo.db;
  } catch (error) {
    throw new Error(`MongoDB connection failed: ${scrub(error?.message)}`);
  }
}
/** An order's stored record, read straight from the server's store (MongoDB `guest_orders` or the local JSON file). */
async function storedOrder(id) {
  if (serverCfg.json?.orderStorage === "mongodb") {
    const db = await mongoDb();
    try {
      return await db.collection("guest_orders").findOne({ orderId: id }, { projection: { _id: 0 } });
    } catch (error) {
      throw new Error(`MongoDB read failed: ${scrub(error?.message)}`);
    }
  }
  const file = resolvePath(WEB, process.env.ORDERS_FILE?.trim() || join(".data", "orders.json"));
  return (JSON.parse(readFileSync(file, "utf8")).orders ?? []).find((o) => o.id === id) ?? null;
}

// ───────────────────────────── 0. preflight ─────────────────────────────

section(NODES.pre);
let chainId = null;
try {
  chainId = await pub.getChainId();
} catch {
  console.error(`Anvil isn't answering at ${RPC}. Start it with: anvil`);
  process.exit(1);
}
if (chainId !== 31337) {
  console.error(`Refusing to run: ${RPC} is chain ${chainId}, not local Anvil (31337).`);
  process.exit(1);
}
const hubCode = await pub.getCode({ address: HUB });
check(NODES.pre, "Anvil 31337 with AgentPayHub deployed", hubCode && hubCode !== "0x", HUB);
let serverCfg;
try {
  serverCfg = await api("/api/config");
} catch {
  console.error(`The web app isn't answering at ${BASE}. Start it with: cd web && npm run dev`);
  process.exit(1);
}
check(
  NODES.pre,
  "Web app reads deployments/31337.json",
  serverCfg.status === 200 && same(serverCfg.json?.hub, HUB) && serverCfg.json?.configSource === "deployments-file",
  `${BASE} · configSource ${serverCfg.json?.configSource}`,
);
{
  // --expect-storage mongodb|local-file pins the backend; without it either label passes.
  const want = opt("--expect-storage", process.env.ANCHORIUM_EXPECT_STORAGE ?? "");
  const got = serverCfg.json?.orderStorage;
  const leaks = /mongodb(\+srv)?:\/\//i.test(JSON.stringify(serverCfg.json ?? {}));
  check(
    NODES.pre,
    `GET /api/config reports orderStorage${want ? ` = ${want}` : ""} (label only, no connection string)`,
    (want ? got === want : got === "mongodb" || got === "local-file") && !leaks,
    `orderStorage ${got}${leaks ? " · LEAKS A CONNECTION STRING" : ""}`,
  );
}
const [chaiActive, cloudActive, globalActive, priyaHolder, raviProfile] = await Promise.all([
  read("getProfile", [chai]),
  read("getProfile", [cloudnode]),
  read("getProfile", [globalpass]),
  read("isAgentHolder", [priya]),
  read("getProfile", [ravi]),
]);
check(
  NODES.pre,
  "Roles: chai.ai, cloudnode.ai, globalpass.ai active merchants; priya.ai holder; ravi.ai never opted in",
  chaiActive.active && cloudActive.active && globalActive.active && priyaHolder && !raviProfile.active,
);

// ───────────────────────────── 4. contract ─────────────────────────────

section(NODES.n4);
if (flag("--skip-forge")) {
  console.log("  skip  forge test (--skip-forge)");
} else {
  const forge = findBin("forge");
  if (!forge) {
    check(NODES.n4, "forge test", false, "forge not found (install Foundry)");
  } else {
    const r = spawnSync(forge, ["test"], { cwd: join(ROOT, "contracts"), encoding: "utf8", maxBuffer: 64 << 20 });
    const out = `${r.stdout}\n${r.stderr}`;
    const m = /(\d+) tests passed, (\d+) failed, (\d+) skipped \((\d+) total tests\)/.exec(out);
    check(NODES.n4, "forge test (AgentPayHub unit + invariant suites)", r.status === 0 && m && m[2] === "0", m ? `${m[1]}/${m[4]} passed` : "no summary line");
  }
}
const untouched = spawnSync("git", ["diff", "--quiet", "HEAD", "--", "contracts/src/AgentPayHub.sol"], { cwd: ROOT }).status === 0;
check(NODES.n4, "AgentPayHub.sol unchanged (Layer 1 intact)", untouched);

// ───────────────────────────── 2 + 1. skill dry run, encoders, quotes ─────────────────────────────

section(NODES.n2);
let dry = null;
await guard(NODES.n2, "Skill dry run on Anvil", async () => {
  const out = join(tmp, "dryrun.json");
  const r = spawnSync(process.execPath, [join(SKILL, "scripts", "test-dry-run.mjs"), "--out", out], { cwd: SKILL, encoding: "utf8" });
  const m = /(\d+)\/(\d+) passed/.exec(r.stdout ?? "");
  check(NODES.n2, "Skill dry run on Anvil (activate, pay, escrow, split, stats)", r.status === 0 && m && m[1] === m[2], m ? `${m[1]}/${m[2]} passed` : (r.stderr || r.stdout).slice(0, 200));
  if (existsSync(out)) dry = JSON.parse(readFileSync(out, "utf8"));
});

const ENCODE = join(SKILL, "scripts", "encode.mjs");
const encodeCases = [
  {
    name: "payInstant Native",
    args: ["payInstant", "--recipient", chai, "--token", "NATIVE", "--amountWei", "1000000000000000", "--fiat", "INR", "--fiatMinor", "5000", "--memo", "chai"],
    expect: [["payInstant", HUB]],
  },
  {
    name: "createEscrow USDT (approve → create)",
    args: ["createEscrow", "--payee", chai, "--token", "USDT", "--amountWei", (10n * E18).toString(), "--hours", "2", "--fiat", "INR", "--fiatMinor", "85000", "--memo", "ORDER:AP-4821"],
    expect: [["approve", USDT], ["createEscrow", HUB]],
  },
  { name: "releaseEscrow", args: ["releaseEscrow", "--id", "0"], expect: [["releaseEscrow", HUB]] },
];
for (const c of encodeCases) {
  await guard(NODES.n2, `encode.mjs ${c.name}`, async () => {
    const out = JSON.parse(execFileSync(process.execPath, [ENCODE, ...c.args, "--from", priya, "--chain", "local", "--json"], { cwd: SKILL, encoding: "utf8" }));
    const problems = [];
    if (out.steps?.length !== c.expect.length) problems.push(`${out.steps?.length} steps`);
    (out.steps ?? []).forEach((s, i) => {
      const [fn, to] = c.expect[i] ?? [];
      const decoded = decodeFunctionData({ abi: fn === "approve" ? erc20Abi : hubAbi, data: s.data });
      if (decoded.functionName !== fn) problems.push(`step ${i + 1} decodes to ${decoded.functionName}`);
      if (!same(s.to, to)) problems.push(`step ${i + 1} targets ${s.to}`);
      const expected = `baw contract-call preview --binanceChainId 56 --from ${priya} --to ${s.to} --value ${s.value} --inputData ${s.data} --json`;
      if (s.cli !== expected) problems.push(`step ${i + 1} preview command differs`);
      if (fn === "createEscrow" && decoded.args[6] !== "ORDER:AP-4821") problems.push("memo lost");
    });
    if (out.execute !== "baw contract-call execute --requestId <REQUEST_ID> --json") problems.push("execute command differs");
    check(NODES.n2, `encode.mjs ${c.name} → ABI-valid baw preview/execute`, !problems.length, problems.join("; ") || `${out.steps.length} step(s)`);
  });
}
await guard(NODES.n2, "web = skill calldata", async () => {
  // The web app's "Copy baw CLI" (via /api/quote) and the skill's encode.mjs must emit the very same transaction.
  const memo = "Parity check";
  const q = await api(`/api/quote?fiat=INR&amount=850&token=USDT&action=escrow&recipient=chai.ai&durationHours=2&memo=${encodeURIComponent(memo)}&from=${priya}`);
  if (q.status !== 200) throw new Error(`quote HTTP ${q.status}: ${q.json?.error}`);
  const args = ["createEscrow", "--payee", chai, "--token", "USDT", "--amountWei", q.json.tokenAmountWei, "--deadline", String(q.json.deadline)];
  args.push("--fiat", "INR", "--fiatMinor", String(q.json.fiatAmountMinor), "--memo", memo, "--from", priya, "--chain", "local", "--json");
  const enc = JSON.parse(execFileSync(process.execPath, [ENCODE, ...args], { cwd: SKILL, encoding: "utf8" }));
  const pick = (steps) => JSON.stringify((steps ?? []).map((s) => [s.to.toLowerCase(), String(s.value), s.data, s.cli]));
  check(NODES.n2, "Web app and skill build identical calldata + baw commands (₹850 USDT escrow)", q.json.steps?.length === 2 && pick(q.json.steps) === pick(enc.steps), `${enc.steps?.length} steps`);
});
await guard(NODES.n2, "web = skill calldata (SOL)", async () => {
  // Any coin but Native approves the token actually paid: the skill must target SOL itself, exactly like the web quote.
  const memo = "Parity check";
  const q = await api(`/api/quote?fiat=INR&amount=850&token=SOL&action=pay&recipient=cloudnode.ai&memo=${encodeURIComponent(memo)}&from=${priya}`);
  if (q.status !== 200) throw new Error(`quote HTTP ${q.status}: ${q.json?.error}`);
  const args = ["payInstant", "--recipient", cloudnode, "--token", "SOL", "--amountWei", q.json.tokenAmountWei, "--fiat", "INR"];
  args.push("--fiatMinor", String(q.json.fiatAmountMinor), "--memo", memo, "--from", priya, "--chain", "local", "--json");
  const enc = JSON.parse(execFileSync(process.execPath, [ENCODE, ...args], { cwd: SKILL, encoding: "utf8" }));
  const pick = (steps) => JSON.stringify((steps ?? []).map((s) => [s.to.toLowerCase(), String(s.value), s.data, s.cli]));
  check(
    NODES.n2,
    "Web app and skill build identical calldata + baw commands (₹850 SOL instant pay: approve SOL → payInstant)",
    q.json.steps?.length === 2 && same(enc.steps?.[0]?.to, TOKENS.SOL) && pick(q.json.steps) === pick(enc.steps),
    `${enc.steps?.map((s) => s.label).join(" → ")}`,
  );
});

const skillDoc = readFileSync(join(SKILL, "SKILL.md"), "utf8");
check(
  NODES.n2,
  "SKILL.md documents settings → preview → execute",
  ["baw wallet settings --json", "baw contract-call preview", "baw contract-call execute"].every((s) => skillDoc.includes(s)),
);

section(NODES.n1);
// 7 coins × 3 currencies. Each quote carries the token, its exact amount at the coin's display precision
// (BTC 6, ETH/SOL/Native 4, NEAR/USDT/USDC 2 decimals), the live USD price, calldata and the baw preview.
const QUOTE_AMOUNT = { INR: "850", USD: "10", EUR: "10" };
const fractionDigits = (text) => (/^[\d,]*\.?(\d*)/.exec(String(text ?? "").trim())?.[1] ?? "").length;
for (const fiat of ["INR", "USD", "EUR"]) {
  for (const token of COIN_LIST) {
    await guard(NODES.n1, `quote ${fiat}/${token}`, async () => {
      const q = await api(`/api/quote?fiat=${fiat}&amount=${QUOTE_AMOUNT[fiat]}&token=${token}&action=pay&recipient=chai.ai`);
      const j = q.json;
      const ok =
        q.status === 200 &&
        j?.ok &&
        BigInt(j.tokenAmountWei) > 0n &&
        j.fiat === fiat &&
        j.token === token &&
        j.tokenSymbol === coinLabel(token) &&
        same(j.tokenAddress, TOKENS[token]) &&
        j.usdPrice > 0 &&
        /^0x[0-9a-f]{8,}/i.test(j.calldata ?? "") &&
        /baw contract-call preview/.test(j.cli ?? "") &&
        String(j.tokenAmountFormatted).endsWith(` ${coinLabel(token)}`) &&
        fractionDigits(j.tokenAmountFormatted) <= COIN_DECIMALS[token];
      check(NODES.n1, `/api/quote ${fiat} → ${token} (Instant Pay to chai.ai)`, ok, ok ? `${j.fiatAmountFormatted} ≈ ${j.tokenAmountFormatted}` : `HTTP ${q.status} ${j?.error ?? ""}`);
    });
  }
}
await guard(NODES.n1, "USDT two-step", async () => {
  const q = await api(`/api/quote?fiat=INR&amount=850&token=USDT&action=escrow&recipient=chai.ai&durationHours=2&from=${ravi}`);
  const labels = (q.json?.steps ?? []).map((s) => s.label);
  check(NODES.n1, "USDT is two steps: exact approve, then the hub call", q.status === 200 && labels.length === 2 && /approve/i.test(labels[0]), labels.join(" → "));
});
await guard(NODES.n1, "Split quote", async () => {
  const q = await api("/api/quote?fiat=INR&amount=400&token=NATIVE&action=split&recipient=chai.ai&shares=4");
  check(NODES.n1, "/api/quote Split Bill ₹400 ÷ 4", q.status === 200 && q.json?.shares === 4, q.json?.splitSummary ?? `HTTP ${q.status}`);
});
if (dry) {
  check(NODES.n1, "Instant Pay, Smart Escrow and Split Bill all settled on-chain (dry run)", !!(dry.txs?.instant && dry.txs?.escrowRelease && dry.txs?.splitShare1));
}

// ───────────────────────────── 3. wallet execution ─────────────────────────────

section(NODES.n3);
const drawer = readFileSync(join(WEB, "src", "components", "dev-mode-drawer.tsx"), "utf8");
const hubCallsSrc = readFileSync(join(WEB, "src", "lib", "hub-calls.ts"), "utf8");
const drawerOrder = ["{BAW_SETTINGS_COMMAND}", "Developer Mode → Enable", "{PREVIEW_TEMPLATE}", "{BAW_EXECUTE_COMMAND}"].map((s) => drawer.indexOf(s));
check(
  NODES.n3,
  "Dev Mode drawer: 1 wallet settings → 2 enable Developer Mode → 3 preview → execute",
  drawerOrder.every((at, i) => at >= 0 && (i === 0 || at > drawerOrder[i - 1])) &&
    hubCallsSrc.includes('BAW_SETTINGS_COMMAND = "baw wallet settings --json"') &&
    hubCallsSrc.includes('BAW_EXECUTE_COMMAND = "baw contract-call execute --requestId <REQUEST_ID> --json"'),
  drawerOrder.every((at) => at >= 0) ? "steps in order" : "a step is missing",
);
const webPkg = JSON.parse(readFileSync(join(WEB, "package.json"), "utf8"));
const deps = Object.keys({ ...webPkg.dependencies, ...webPkg.devDependencies });
const wagmiCfg = readFileSync(join(WEB, "src", "lib", "wagmi.ts"), "utf8");
check(
  NODES.n3,
  "Browser wallets connect via injected / EIP-6963, no QR-login or relay SDK (offline pay-link code only)",
  wagmiCfg.includes("multiInjectedProviderDiscovery: true") && !deps.some((d) => d !== "qrcode-generator" && /qr|walletconnect|reown|web3modal/i.test(d)),
  deps.filter((d) => /wagmi|viem/.test(d)).join(", "),
);

// ───────────────────────────── 5. Agent ID + feed ─────────────────────────────

section(NODES.n5);
await guard(NODES.n5, "Feed", async () => {
  const [answer, usdE8] = await Promise.all([
    FEED ? pub.readContract({ address: FEED, abi: mockFeedAbi, functionName: "answer" }) : Promise.resolve(null),
    read("quoteUsdValueE8", ["0x0000000000000000000000000000000000000000", E18]),
  ]);
  const q = await api("/api/quote?fiat=USD&amount=10&token=NATIVE&action=pay&recipient=chai.ai");
  check(
    NODES.n5,
    "Hub reads the Chainlink-style feed; /api/quote prices Native from it",
    answer !== null && usdE8 === BigInt(answer) && /hub oracle/.test(q.json?.rates?.priceSource ?? ""),
    `$${(Number(usdE8) / 1e8).toFixed(2)} · ${q.json?.rates?.priceSource}`,
  );
});
await guard(NODES.n5, "Agent ID gate", async () => {
  const accounts = await pub.request({ method: "eth_accounts" });
  let outsider = null;
  for (const a of accounts.slice().reverse()) {
    if (!(await read("isAgentHolder", [getAddress(a)]))) {
      outsider = getAddress(a);
      break;
    }
  }
  if (!outsider) return check(NODES.n5, "Non-holders are rejected on-chain (NotAgentIdHolder)", true, "every dev account already holds a mock Agent ID");
  let reason = "no revert";
  try {
    await pub.call({
      account: outsider,
      to: HUB,
      value: 1000n,
      data: encodeFunctionData({ abi: hubAbi, functionName: "payInstant", args: [chai, "0x0000000000000000000000000000000000000000", 1000n, "0x494e52", 1n, ""] }),
    });
  } catch (error) {
    reason = explain(error);
  }
  check(NODES.n5, "Non-holders are rejected on-chain (NotAgentIdHolder)", /NotAgentIdHolder/.test(reason), reason);
});
const chaiQuote = await api("/api/quote?fiat=INR&amount=50&token=NATIVE&action=pay&recipient=chai.ai");
check(NODES.n5, "Option A handle resolution: chai.ai → opted-in address", same(chaiQuote.json?.recipient?.address ?? chaiQuote.json?.recipient, chai) || same(chaiQuote.json?.to, HUB));

// ───────────────────────────── privacy + bad input ─────────────────────────────

section(NODES.priv);
await guard(NODES.priv, "/pay/ravi.ai", async () => {
  const page = await api("/pay/ravi.ai");
  const html = visibleHtml(page.text);
  check(
    NODES.priv,
    "/pay/ravi.ai hides the wallet (neutral not-activated message)",
    page.status === 200 && !html.toLowerCase().includes(ravi.toLowerCase()) && html.includes("has not activated an Anchorium Pulse profile"),
  );
  const byAddress = visibleHtml((await api(`/pay/${ravi}`)).text);
  check(NODES.priv, "/pay/<ravi address> doesn't reveal the handle", !/ravi\.ai/i.test(byAddress) && byAddress.includes("has not activated"));
});
const badQuotes = [
  ["fiat=GBP&amount=50&token=NATIVE&action=pay&recipient=chai.ai", 400],
  ["fiat=INR&amount=-5&token=NATIVE&action=pay&recipient=chai.ai", 400],
  ["fiat=INR&amount=50&token=DOGE&action=pay&recipient=chai.ai", 400],
  ["fiat=INR&amount=50&token=NATIVE&action=pay&recipient=ravi.ai", 404],
  ["fiat=INR&amount=50&token=NATIVE&action=pay&recipient=nobody-here-123.ai", 404],
];
for (const [q, want] of badQuotes) {
  const r = await api(`/api/quote?${q}`);
  check(NODES.priv, `/api/quote ${q.split("&").find((p) => /GBP|-5|DOGE|ravi|nobody/.test(p))} → ${want}`, r.status === want && !r.text.toLowerCase().includes(ravi.toLowerCase()), `HTTP ${r.status} · ${r.json?.error}`);
}
const badOrders = [
  [{ itemId: "nope", fiat: "INR", token: "USDT" }, 400],
  [{ itemId: "prompt-pack", fiat: "GBP", token: "USDT" }, 400],
  [{ itemId: "prompt-pack", fiat: "INR", token: "DOGE" }, 400],
];
for (const [body, want] of badOrders) {
  const r = await post("/api/orders", body);
  check(NODES.priv, `POST /api/orders ${JSON.stringify(body)} → ${want}`, r.status === want, r.json?.error);
}
const missing = await api("/api/orders/AP-0000");
const garbage = await api("/api/orders/hello");
check(NODES.priv, "GET /api/orders/AP-0000 → 404, /api/orders/hello → 400", missing.status === 404 && garbage.status === 400, `${missing.status} / ${garbage.status}`);
const page404 = await api("/order/AP-0000");
const split404 = await api("/split/999999");
check(NODES.priv, "Unknown /order and /split ids are real 404s", page404.status === 404 && split404.status === 404, `${page404.status} / ${split404.status}`);

// ───────────────────────────── E2E guest checkout ─────────────────────────────

section(NODES.e2e);
let e2e = null; // { id, key, releaseTx, trustAfter }
let SPONSOR = null; // the spare dev account that sponsors every test order

async function pickSponsor() {
  if (opt("--sponsor") === "priya") return { address: priya, handle: "priya", note: "priya.ai (forced)" };
  const accounts = (await pub.request({ method: "eth_accounts" })).map((a) => getAddress(a));
  for (let i = 0; i < accounts.length; i++) {
    const a = accounts[i];
    // Never a named demo role (older deployment files without testAccounts: skip #0–#2 as before).
    if (RESERVED.has(a.toLowerCase()) || (!RESERVED.size && i < 3)) continue;
    const holder = await read("isAgentHolder", [a]);
    if (holder && (await read("hasReleasedTo", [a, chai]))) continue;
    if (!holder) await send(a, { to: AGENT, data: encodeFunctionData({ abi: mockAgentAbi, functionName: "mint", args: [a, `e2e-sponsor-${i}`] }) });
    // Mock test coins only (the local mock tokens mint permissionlessly).
    let minted = false;
    for (const [coin, amount] of Object.entries(MOCK_TOPUP)) {
      if (!TOKENS[coin] || (await coinBalance(coin, a)) >= amount / 10n) continue;
      await send(a, { to: TOKENS[coin], data: encodeFunctionData({ abi: mockUsdtAbi, functionName: "mint", args: [a, amount] }) });
      minted = true;
    }
    const handle = await pub.readContract({ address: AGENT, abi: mockAgentAbi, functionName: "handleOf", args: [a] });
    const extras = [...(holder ? [] : ["mock Agent ID"]), ...(minted ? ["mock test coins"] : [])];
    return { address: a, handle, note: `Anvil #${i} ${handle}.ai${extras.length ? ` (${extras.join(" + ")} minted locally)` : ""}` };
  }
  return { address: priya, handle: "priya", note: "priya.ai (no spare dev account left)" };
}

async function lockFor(order, sponsor, seconds = 2 * 3600) {
  const amount = BigInt(order.tokenAmountWei);
  // Every coin but NATIVE is an ERC-20: approve the exact amount first.
  if (order.token !== "NATIVE") await send(sponsor, { to: order.tokenAddress, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [HUB, amount] }) });
  const deadline = BigInt((await chainNow()) + seconds);
  const receipt = await send(sponsor, {
    to: HUB,
    value: order.token === "NATIVE" ? amount : 0n,
    data: encodeFunctionData({
      abi: hubAbi,
      functionName: "createEscrow",
      args: [order.merchant.address, order.tokenAddress, amount, deadline, order.fiatCurrencyHex, BigInt(order.fiatAmountMinor), order.memo],
    }),
  });
  const ev = parseEventLogs({ abi: hubAbi, logs: receipt.logs, eventName: "EscrowCreated" }).find((l) => same(l.address, HUB));
  return { escrowId: ev.args.id.toString(), txHash: receipt.transactionHash };
}

async function bindAs(order, sponsor, lock, payoutNote, signer = sponsor) {
  const signature = await wallet.signMessage({ account: signer, message: bindMessage({ orderId: order.id, escrowId: lock.escrowId, sponsor, payoutNote }) });
  return post(`/api/orders/${order.id}/bind-escrow`, { escrowId: lock.escrowId, txHash: lock.txHash, sponsorAddress: sponsor, signature, payoutNote });
}

await guard(NODES.e2e, "Guest Checkout E2E", async () => {
  const sponsorInfo = await pickSponsor();
  const sponsor = sponsorInfo.address;
  SPONSOR = sponsor;
  console.log(`  ····  sponsor: ${sponsorInfo.note}`);

  const before = {
    usdt: await usdtBalance(chai),
    trust: await read("trustScore", [chai]),
    payPage: trustOnPayPage((await api("/pay/chai.ai")).text),
  };

  // Step 1: Rohan (no wallet) places the ₹850 / 10 USDT order.
  const created = await post("/api/orders", { itemId: "prompt-pack", fiat: "INR", token: "USDT", buyerName: "Rohan" });
  const o = created.json?.order;
  const key = created.json?.buyerKey;
  check(
    NODES.e2e,
    "1 Guest order created → OPEN (₹850 + ₹10 sponsor fee = ₹860 off-chain; 10 USDT on-chain to chai.ai)",
    created.status === 201 &&
      o?.status === "OPEN" &&
      ORDER_RE.test(o.id) &&
      o.fiatAmountMinor === "85000" &&
      o.tokenAmountWei === (10n * E18).toString() &&
      same(o.merchant.address, chai) &&
      o.fees?.sponsorFeeFiatMinor === 1000 &&
      o.fees?.totalBuyerPayableFiatMinor === 86000 &&
      !!key,
    o ? `${o.id} · ${o.fiatAmountFormatted} + ${o.fees?.sponsorFeeFormatted} = ${o.fees?.totalBuyerPayableFormatted} · ${o.tokenAmountFormatted}` : `HTTP ${created.status} ${created.json?.error}`,
  );
  if (!o) return;
  const desk0 = await api("/api/orders?scope=desk");
  const listed = desk0.json?.open?.find((x) => x.id === o.id);
  check(NODES.priv, "Sponsor Desk lists the open order without buyer name or unlock code", !!listed && !JSON.stringify(listed).includes("Rohan") && !JSON.stringify(listed).includes("PULSE-"));

  const fakeSig = `0x${"11".repeat(65)}`;
  const fake = await post(`/api/orders/${o.id}/bind-escrow`, { escrowId: "999999", txHash: `0x${"ab".repeat(32)}`, sponsorAddress: sponsor, signature: fakeSig, payoutNote: "x" });
  check(NODES.priv, "bind-escrow rejects a fake escrowId → 400", fake.status === 400, fake.json?.error);

  // Step 2: the sponsor locks 10 USDT for chai.ai (approve + createEscrow) and binds it (signed payout note).
  const lock = await lockFor(o, sponsor);
  const early = await post(`/api/orders/${o.id}/confirm-release`, { releaseTxHash: lock.txHash });
  check(NODES.priv, "confirm-release refuses while the escrow is still open → 409", early.status === 409, early.json?.error);
  const forged = await bindAs(o, sponsor, lock, "Pay me instead", ravi);
  check(NODES.priv, "bind-escrow rejects a signature from another wallet → 403", forged.status === 403, forged.json?.error);
  const payoutNote = "Bank transfer to A/C ending 4821 (test sponsor), reference = order ID";
  const bound = await bindAs(o, sponsor, lock, payoutNote);
  const b = bound.json?.order;
  check(
    NODES.e2e,
    "2 Escrow verified on-chain → ESCROW_LOCKED",
    bound.status === 200 && b?.status === "ESCROW_LOCKED" && b.escrow?.id === lock.escrowId && b.payoutNote === payoutNote,
    b ? `escrow #${b.escrow?.id} · tx ${lock.txHash.slice(0, 10)}…` : bound.json?.error,
  );
  const publicView = (await api(`/api/orders/${o.id}`)).json?.order;
  const buyerView = (await api(`/api/orders/${o.id}`, { headers: { "x-buyer-key": key } })).json?.order;
  check(
    NODES.priv,
    "Public order view hides payout note, buyer name and the non-opted-in sponsor handle",
    publicView?.status === "ESCROW_LOCKED" && publicView.payoutNote === undefined && publicView.buyerName === null && publicView.sponsor?.handle === null,
  );
  check(
    NODES.e2e,
    "  Buyer sees the badge data: escrow #, sponsor handle, tx hash, payout note",
    buyerView?.access === "buyer" && buyerView.payoutNote === payoutNote && buyerView.sponsor?.handle === `${sponsorInfo.handle}.ai` && buyerView.escrow?.txHash === lock.txHash,
    buyerView?.sponsor?.handle,
  );

  // Step 3: Rohan settles ₹850 off-chain, then reports it.
  const noKey = await post(`/api/orders/${o.id}/mark-paid`, { buyerRef: "REF-99102" });
  const wrongKey = await post(`/api/orders/${o.id}/mark-paid`, { buyerRef: "REF-99102" }, { "x-buyer-key": "not-the-key" });
  check(NODES.priv, "mark-paid needs the buyer's key (401 without, 403 wrong)", noKey.status === 401 && wrongKey.status === 403, `${noKey.status} / ${wrongKey.status}`);
  const paid = await post(`/api/orders/${o.id}/mark-paid`, { buyerRef: "REF-99102" }, { "x-buyer-key": key });
  check(NODES.e2e, "3 Buyer reports the off-chain payment → PAYMENT_REPORTED", paid.status === 200 && paid.json?.order?.status === "PAYMENT_REPORTED", paid.json?.error);
  const again = await post(`/api/orders/${o.id}/mark-paid`, {}, { "x-buyer-key": key });
  check(NODES.priv, "mark-paid only from ESCROW_LOCKED (second call → 409)", again.status === 409);

  const expires = new Date(Date.now() + 3600_000).toISOString();
  const accessSig = await wallet.signMessage({ account: sponsor, message: accessMessage(sponsor, expires) });
  const deskAuth = await api(`/api/orders?scope=desk&sponsor=${sponsor}`, {
    headers: { "x-sponsor-address": sponsor, "x-sponsor-expires": expires, "x-sponsor-signature": accessSig },
  });
  const mine = deskAuth.json?.mine?.find((x) => x.id === o.id);
  check(
    NODES.e2e,
    "  Sponsor Desk alert: Payment Reported (Ref: REF-99102)",
    deskAuth.json?.sponsor?.authorized && mine?.status === "PAYMENT_REPORTED" && mine.buyerRef === "REF-99102" && mine.buyerName === "Rohan",
  );
  const deskAnon = await api(`/api/orders?scope=desk&sponsor=${sponsor}`);
  check(NODES.priv, "Without the desk signature the reference stays private", deskAnon.json?.mine?.find((x) => x.id === o.id)?.buyerRef === undefined);

  // Step 4: the sponsor confirms receipt and releases; the server checks getEscrow == Released.
  const released = await send(sponsor, { to: HUB, data: encodeFunctionData({ abi: hubAbi, functionName: "releaseEscrow", args: [BigInt(lock.escrowId)] }) });
  const confirmed = await post(`/api/orders/${o.id}/confirm-release`, { releaseTxHash: released.transactionHash });
  check(NODES.e2e, "4 Release verified on-chain → COMPLETED", confirmed.status === 200 && confirmed.json?.order?.status === "COMPLETED", confirmed.json?.error);

  const done = (await api(`/api/orders/${o.id}`, { headers: { "x-buyer-key": key } })).json?.order;
  const anonDone = (await api(`/api/orders/${o.id}`)).json?.order;
  check(
    NODES.e2e,
    "  Unlock code returned to the buyer only",
    /^PULSE-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(done?.unlockCode ?? "") && anonDone?.unlockCode === undefined,
    done?.unlockCode,
  );
  const after = { usdt: await usdtBalance(chai), trust: await read("trustScore", [chai]) };
  check(NODES.e2e, "  Merchant chai.ai gained exactly +10 USDT", after.usdt - before.usdt === 10n * E18, `${(after.usdt - before.usdt) / E18} USDT`);
  check(
    NODES.e2e,
    "  Merchant trust score +1 (on-chain and in the order)",
    after.trust === before.trust + 1n && done?.release?.trustIncremented === true && done.release.merchantTrustScore === Number(after.trust),
    `${before.trust} → ${after.trust}`,
  );
  check(NODES.e2e, "  Sponsor earned a Verified Sponsored Fulfillment (live from events)", (done?.sponsor?.fulfillments ?? 0) >= 1, `${done?.sponsor?.fulfillments} total`);
  const payAfter = trustOnPayPage((await api("/pay/chai.ai")).text);
  check(NODES.n6, "/pay/chai.ai shows the incremented trust score", payAfter === Number(after.trust) && payAfter === (before.payPage ?? -1) + 1, `${before.payPage} → ${payAfter}`);

  const png = await fetchPng(`/api/receipt?tx=${released.transactionHash}`);
  check(NODES.e2e, "  Guest Checkout receipt → 200 PNG", png.status === 200 && png.type.startsWith("image/png") && png.png, `${png.bytes} bytes`);
  const receiptPage = await api(`/receipt?tx=${released.transactionHash}`);
  check(NODES.n6, "Receipt page: “paid via Guest Checkout”, verified on-chain", receiptPage.status === 200 && receiptPage.text.includes("paid via Guest Checkout") && receiptPage.text.includes("Verified on-chain"));

  e2e = { id: o.id, key, releaseTx: released.transactionHash, trustAfter: Number(after.trust), sponsor };
});

// Refund + cancel paths, both synced only after on-chain verification.
await guard(NODES.e2e, "Merchant cancel path", async () => {
  const sponsor = e2e?.sponsor ?? priya;
  const created = await post("/api/orders", { itemId: "micro-tip", fiat: "INR", token: "USDT" });
  const o = created.json.order;
  const lock = await lockFor(o, sponsor);
  const bound = await bindAs(o, sponsor, lock, "");
  const sponsorBefore = await usdtBalance(sponsor);
  await send(chai, { to: HUB, data: encodeFunctionData({ abi: hubAbi, functionName: "cancelEscrowByPayee", args: [BigInt(lock.escrowId)] }) });
  const synced = await post(`/api/orders/${o.id}/sync`, {});
  const back = (await usdtBalance(sponsor)) - sponsorBefore;
  check(
    NODES.e2e,
    "Merchant cancels any time → CANCELLED, sponsor refunded",
    bound.status === 200 && synced.json?.order?.status === "CANCELLED" && back === BigInt(o.tokenAmountWei),
    `${o.id} · escrow #${lock.escrowId}`,
  );
});
if (flag("--no-time-travel")) {
  console.log("  skip  refund path (--no-time-travel)");
} else {
  await guard(NODES.e2e, "Refund path", async () => {
    const sponsor = e2e?.sponsor ?? priya;
    const created = await post("/api/orders", { itemId: "api-credits", fiat: "USD", token: "USDT" });
    const o = created.json.order;
    const lock = await lockFor(o, sponsor);
    await bindAs(o, sponsor, lock, "");
    const notYet = await pub
      .call({ account: sponsor, to: HUB, data: encodeFunctionData({ abi: hubAbi, functionName: "refundExpiredEscrow", args: [BigInt(lock.escrowId)] }) })
      .then(() => "no revert")
      .catch(explain);
    await pub.request({ method: "evm_increaseTime", params: [2 * 3600 + 120] });
    await pub.request({ method: "evm_mine", params: [] });
    if (FEED) {
      // Keep the local price feed fresh after the time jump (the hub treats prices older than 24 h as stale).
      const answer = await pub.readContract({ address: FEED, abi: mockFeedAbi, functionName: "answer" });
      await send(chai, { to: FEED, data: encodeFunctionData({ abi: mockFeedAbi, functionName: "setAnswer", args: [answer] }) });
    }
    await send(sponsor, { to: HUB, data: encodeFunctionData({ abi: hubAbi, functionName: "refundExpiredEscrow", args: [BigInt(lock.escrowId)] }) });
    const synced = await post(`/api/orders/${o.id}/sync`, {});
    check(
      NODES.e2e,
      "Sponsor refunds after the deadline → REFUNDED (advanced Anvil ~2 h)",
      /EscrowNotExpired/.test(notYet) && synced.json?.order?.status === "REFUNDED",
      `${o.id} · before expiry: ${notYet}`,
    );
  });
}

/** Sponsor locks and binds, the buyer reports the off-chain payment, the sponsor releases; every status as reported. */
async function runLifecycle(order, key, sponsor, merchantAddress, coin) {
  const fresh = !(await read("hasReleasedTo", [sponsor, merchantAddress]));
  const [before, trustBefore] = await Promise.all([coinBalance(coin, merchantAddress), read("trustScore", [merchantAddress])]);
  const statuses = [];
  const lock = await lockFor(order, sponsor);
  const bound = await bindAs(order, sponsor, lock, "Bank transfer to the test sponsor, reference = order ID");
  statuses.push(bound.json?.order?.status ?? `bind HTTP ${bound.status} ${bound.json?.error ?? ""}`.trim());
  const paid = await post(`/api/orders/${order.id}/mark-paid`, { buyerRef: "REF-7731" }, { "x-buyer-key": key });
  statuses.push(paid.json?.order?.status ?? `mark-paid HTTP ${paid.status} ${paid.json?.error ?? ""}`.trim());
  const released = await send(sponsor, { to: HUB, data: encodeFunctionData({ abi: hubAbi, functionName: "releaseEscrow", args: [BigInt(lock.escrowId)] }) });
  const confirmed = await post(`/api/orders/${order.id}/confirm-release`, { releaseTxHash: released.transactionHash });
  statuses.push(confirmed.json?.order?.status ?? `confirm HTTP ${confirmed.status} ${confirmed.json?.error ?? ""}`.trim());
  const [after, trustAfter] = await Promise.all([coinBalance(coin, merchantAddress), read("trustScore", [merchantAddress])]);
  const done = (await api(`/api/orders/${order.id}`, { headers: { "x-buyer-key": key } })).json?.order;
  return { statuses, gained: after - before, fresh, trustBefore, trustAfter, lock, releaseTx: released.transactionHash, done };
}

// ───────────────────────────── 7. seven-coin settlement ─────────────────────────────

section(NODES.coins);
const OWNER = getAddress(dep.owner ?? chai);
const coinsTx = { instant: null, escrow: null };
const sponsorFor = async () => SPONSOR ?? (SPONSOR = (await pickSponsor()).address);

await guard(NODES.coins, "Hub allowlist", async () => {
  const missing = COIN_LIST.filter((c) => !TOKENS[c]);
  const erc20 = COIN_LIST.filter((c) => c !== "NATIVE" && TOKENS[c]);
  const flags = await Promise.all(erc20.map((c) => read("allowedToken", [TOKENS[c]])));
  const off = erc20.filter((_, i) => !flags[i]);
  check(
    NODES.coins,
    "All 7 coins deployed on Anvil; the 6 ERC-20 mocks allowlisted with the existing setTokenAllowed",
    !missing.length && !off.length,
    missing.length ? `not deployed: ${missing.join(", ")}` : off.length ? `not allowlisted: ${off.join(", ")}` : COIN_LIST.map(coinLabel).join(" · "),
  );
});
await guard(NODES.coins, "/api/coins", async () => {
  const r = await api("/api/coins");
  const coins = r.json?.coins ?? [];
  const bad = COIN_LIST.filter((c) => {
    const x = coins.find((k) => k.coin === c);
    return !x || !same(x.address, TOKENS[c]) || x.allowed !== true || !(x.usdPrice > 0);
  });
  const fallback = coins.filter((c) => c.fallback).map((c) => c.label);
  check(
    NODES.coins,
    "GET /api/coins: 7 coins, each deployed, enabled on the hub and priced",
    r.status === 200 && coins.length === 7 && !bad.length,
    bad.length ? `problem with ${bad.join(", ")}` : `${coins.map((c) => `${c.label} $${c.usdPrice}`).join(" · ")}${fallback.length ? ` · fallback price: ${fallback.join(", ")}` : ""}`,
  );
});
await guard(NODES.coins, "Quote Ready toggle", async () => {
  const toggle = (on) => send(OWNER, { to: HUB, data: encodeFunctionData({ abi: hubAbi, functionName: "setTokenAllowed", args: [TOKENS.ETH, on] }) });
  let q = null;
  let pv = null;
  let listed = null;
  await toggle(false);
  try {
    await sleep(3_600); // the server caches hub.allowedToken for 3 s on local chains
    q = await api("/api/quote?fiat=INR&amount=850&token=ETH&action=pay&recipient=cloudnode.ai");
    pv = await post("/api/orders/preview", { itemId: "privacy-domain", fiat: "INR", token: "ETH" });
    listed = (await api("/api/coins")).json?.coins?.find((c) => c.coin === "ETH");
  } finally {
    await toggle(true);
  }
  check(
    NODES.coins,
    "setTokenAllowed(ETH, false) → quote still 200, flagged “quote-ready” (Enable on Hub); ETH orders refused (409)",
    q?.status === 200 && q.json?.tokenStatus === "quote-ready" && q.json?.tokenAllowed === false && pv?.status === 409 && listed?.allowed === false,
    `quote ${q?.status} ${q?.json?.tokenStatus} · preview ${pv?.status} · /api/coins allowed=${listed?.allowed}`,
  );
  await sleep(3_600);
  const back = await post("/api/orders/preview", { itemId: "privacy-domain", fiat: "INR", token: "ETH" });
  check(
    NODES.coins,
    "setTokenAllowed(ETH, true) → ETH orders price again",
    back.status === 200 && back.json?.preview?.token === "ETH" && (await read("allowedToken", [TOKENS.ETH])),
    back.json?.preview?.tokenAmountFormatted ?? `HTTP ${back.status} ${back.json?.error ?? ""}`,
  );
});
await guard(NODES.coins, "SOL Instant Pay", async () => {
  const payer = await sponsorFor();
  const name = "Instant Pay ₹850 in SOL to cloudnode.ai, run from the quote's steps (exact approve → payInstant)";
  const q = await api(`/api/quote?fiat=INR&amount=850&token=SOL&action=pay&recipient=cloudnode.ai&from=${payer}`);
  const steps = q.json?.steps ?? [];
  if (q.status !== 200 || !steps.length) return check(NODES.coins, name, false, `HTTP ${q.status} ${q.json?.error ?? ""}`);
  const before = await coinBalance("SOL", cloudnode);
  let last = null;
  for (const s of steps) last = await send(payer, { to: s.to, data: s.data, value: BigInt(s.value ?? "0") });
  const gained = (await coinBalance("SOL", cloudnode)) - before;
  const call = decodeFunctionData({ abi: hubAbi, data: steps.at(-1).data });
  const approveFirst = steps.length === 1 || /approve/i.test(steps[0].label);
  const paidEvent = parseEventLogs({ abi: hubAbi, logs: last.logs, eventName: "PaymentSent" }).find((l) => same(l.address, HUB));
  check(
    NODES.coins,
    name,
    call.functionName === "payInstant" && same(call.args[1], TOKENS.SOL) && approveFirst && !!paidEvent && gained === BigInt(q.json.tokenAmountWei),
    `${q.json.tokenAmountFormatted} · ${steps.map((s) => s.label).join(" → ")} · cloudnode.ai +${weiText(gained, "SOL")}`,
  );
  coinsTx.instant = last.transactionHash;
});
await guard(NODES.coins, "NEAR guest escrow", async () => {
  const sponsor = await sponsorFor();
  const created = await post("/api/orders", { itemId: "wireguard-vpn", fiat: "INR", token: "NEAR", buyerName: "Asha", confirmTotalMinor: 43_000 });
  const o = created.json?.order;
  const key = created.json?.buyerKey;
  check(
    NODES.coins,
    "Guest order settled in NEAR: ₹425 + ₹5 sponsor fee = ₹430 off-chain → OPEN for cloudnode.ai",
    created.status === 201 &&
      o?.status === "OPEN" &&
      o.token === "NEAR" &&
      o.coinSymbol === "NEAR" &&
      same(o.tokenAddress, TOKENS.NEAR) &&
      same(o.merchant.address, cloudnode) &&
      o.fees?.sponsorFeeFiatMinor === 500 &&
      o.fees?.totalBuyerPayableFiatMinor === 43_000,
    o ? `${o.id} · ${o.fiatAmountFormatted} + ${o.fees?.sponsorFeeFormatted} = ${o.fees?.totalBuyerPayableFormatted} · ${o.tokenAmountFormatted}` : `HTTP ${created.status} ${created.json?.error ?? ""}`,
  );
  if (!o) return;
  const r = await runLifecycle(o, key, sponsor, cloudnode, "NEAR");
  check(NODES.coins, `  NEAR escrow: OPEN → ${LIFECYCLE}, each step verified on-chain`, r.statuses.join(" → ") === LIFECYCLE, r.statuses.join(" → "));
  check(NODES.coins, "  cloudnode.ai received exactly the locked NEAR", r.gained === BigInt(o.tokenAmountWei), `+${weiText(r.gained, "NEAR")} · escrow #${r.lock.escrowId}`);
  coinsTx.escrow = r.releaseTx;
});

// ───────────────────────────── 8. merchants + connected sites ─────────────────────────────

section(NODES.market);
const BITLAUNCH = { siteUrl: "https://bitlaunch.io", siteName: "BitLaunch", itemName: "Hourly Cloud Server Credit", priceMinor: 85_000, fiat: "INR", token: "BTC", relay: "cloudnode" };
let marketOrder = null; // { id, key, releaseTx }

await guard(NODES.market, "/api/checkout", async () => {
  const r = await api("/api/checkout");
  const ms = r.json?.merchants ?? [];
  const live = await Promise.all(ms.map(async (m) => Number(await read("trustScore", [m.address])) === m.trustScore));
  const leaks = r.text.toLowerCase().includes(ravi.toLowerCase()) || /ravi\.ai/i.test(r.text);
  check(
    NODES.market,
    "GET /api/checkout: chai.ai, cloudnode.ai, globalpass.ai active with live trust scores; ravi.ai never listed",
    r.status === 200 && ms.map((m) => m.key).sort().join(",") === "chai,cloudnode,globalpass" && live.every(Boolean) && !leaks,
    `${ms.map((m) => `${m.handle} trust ${m.trustScore}`).join(" · ")}${leaks ? " · LEAKS ravi" : ""}`,
  );
  const items = r.json?.items ?? [];
  const per = Object.fromEntries(["chai", "cloudnode", "globalpass"].map((k) => [k, items.filter((i) => i.merchantKey === k).length]));
  const unpriced = items.flatMap((i) => COIN_LIST.filter((c) => !(BigInt(i.tokenAmounts?.[c]?.wei ?? 0) > 0n)).map((c) => `${i.id}/${c}`));
  check(
    NODES.market,
    "Catalogue: 9 items, 3 per merchant, each with an exact amount in all 7 coins",
    items.length === 9 && Object.values(per).every((n) => n === 3) && !unpriced.length,
    `${items.length} items · ${Object.entries(per).map(([k, n]) => `${k} ${n}`).join(", ")}${unpriced.length ? ` · unpriced: ${unpriced.slice(0, 4).join(", ")}` : ""}`,
  );
});
await guard(NODES.market, "Settlement breakdown preview", async () => {
  const r = await post("/api/orders/preview", BITLAUNCH);
  const p = r.json?.preview;
  const b = p?.breakdown;
  check(
    NODES.market,
    "Breakdown for https://bitlaunch.io, ₹850 in BTC: +₹10 sponsor fee, ₹0 protocol fee, ₹0 gas for the buyer, ₹0 tax, total ₹860",
    r.status === 200 &&
      p?.kind === "site" &&
      p.site?.url === "https://bitlaunch.io" &&
      p.site?.name === "BitLaunch" &&
      same(p.merchant?.address, cloudnode) &&
      p.token === "BTC" &&
      BigInt(p.tokenAmountWei) > 0n &&
      b?.sponsorFeeFiatMinor === 1000 &&
      b.sponsorFeeFormatted === "₹10" &&
      b.totalBuyerPayableFiatMinor === 86_000 &&
      b.totalBuyerPayableFormatted === "₹860" &&
      b.protocolFeeFormatted === "₹0" &&
      b.platformTaxFormatted === "₹0" &&
      /VDA TDS/.test(b.taxNote ?? ""),
    p ? `${b.itemFormatted} + ${b.sponsorFeeFormatted} = ${b.totalBuyerPayableFormatted} · ${p.tokenAmountFormatted} → ${p.merchant.handle} · sponsor's network fee ${b.networkFeeFormatted ?? "n/a"}` : `HTTP ${r.status} ${r.json?.error ?? ""}`,
  );
  const tier = async (priceMinor) => (await post("/api/orders/preview", { ...BITLAUNCH, token: "USDT", priceMinor })).json?.preview?.breakdown;
  const lo = await tier(49_900);
  const hi = await tier(50_000);
  check(
    NODES.market,
    "Sponsor fee tiers: ₹499 → +₹5 (₹504), ₹500 → +₹10 (₹510)",
    lo?.sponsorFeeFiatMinor === 500 && lo.totalBuyerPayableFiatMinor === 50_400 && hi?.sponsorFeeFiatMinor === 1000 && hi.totalBuyerPayableFiatMinor === 51_000,
    `${lo?.totalBuyerPayableFormatted} / ${hi?.totalBuyerPayableFormatted}`,
  );
});
await guard(NODES.market, "Connected-site validation", async () => {
  const bad = [
    ["http://", { siteUrl: "http://bitlaunch.io" }],
    ["localhost", { siteUrl: "https://localhost" }],
    ["IP literal", { siteUrl: "https://127.0.0.1" }],
    ["credentials", { siteUrl: "https://user:pass@bitlaunch.io" }],
    ["no item", { itemName: "" }],
    ["unknown relay", { relay: "ravi" }],
    ["over the cap", { priceMinor: 50_000_000 }],
  ];
  const got = [];
  for (const [label, patch] of bad) {
    const r = await post("/api/orders/preview", { ...BITLAUNCH, token: "USDT", ...patch });
    got.push({ label, status: r.status, leaks: r.text.toLowerCase().includes(ravi.toLowerCase()) });
  }
  const wrong = got.filter((g) => g.status !== 400 || g.leaks);
  check(
    NODES.market,
    "Connected sites → 400 for http://, localhost, IP literals, credentials, no item, unknown relay, over the cap",
    !wrong.length,
    wrong.length ? wrong.map((g) => `${g.label} → ${g.status}${g.leaks ? " (leaks ravi)" : ""}`).join(", ") : `${got.length}/${got.length} rejected`,
  );
  const open0 = (await api("/api/orders?scope=desk")).json?.open?.length ?? null;
  const stale = await post("/api/orders", { ...BITLAUNCH, token: "USDT", confirmTotalMinor: 85_000 });
  const open1 = (await api("/api/orders?scope=desk")).json?.open?.length ?? null;
  check(NODES.market, "POST /api/orders with a stale confirmed total → 409, nothing saved", stale.status === 409 && /₹860/.test(stale.json?.error ?? "") && open0 === open1, stale.json?.error);
});
await guard(NODES.market, "Connected-site order", async () => {
  const sponsor = await sponsorFor();
  const created = await post("/api/orders", { ...BITLAUNCH, buyerName: "Meera", confirmTotalMinor: 86_000 });
  const o = created.json?.order;
  const key = created.json?.buyerKey;
  check(
    NODES.market,
    "Connected-site order: https://bitlaunch.io, ₹850 in BTC via relay cloudnode.ai → OPEN (₹860 total)",
    created.status === 201 &&
      o?.status === "OPEN" &&
      o.site?.url === "https://bitlaunch.io" &&
      o.site?.name === "BitLaunch" &&
      o.item?.id === "site:bitlaunch.io" &&
      o.token === "BTC" &&
      same(o.tokenAddress, TOKENS.BTC) &&
      same(o.merchant.address, cloudnode) &&
      o.fees?.sponsorFeeFiatMinor === 1000 &&
      o.fees?.totalBuyerPayableFiatMinor === 86_000,
    o ? `${o.id} · ${o.tokenAmountFormatted} · ${o.fees?.totalBuyerPayableFormatted}` : `HTTP ${created.status} ${created.json?.error ?? ""}`,
  );
  if (!o) return;
  const stored = await storedOrder(o.id);
  const where = serverCfg.json?.orderStorage === "mongodb" ? `MongoDB ${mongo?.dbName ?? ""}.guest_orders` : "the local order file";
  check(
    NODES.market,
    `  Stored (${serverCfg.json?.orderStorage}): connectedSiteUrl, connectedSiteName, coinSymbol BTC, sponsorFeeFiatMinor 1000, totalBuyerPayableFiatMinor 86000, estimatedNetworkFeeInr, taxNote`,
    stored?.connectedSiteUrl === "https://bitlaunch.io" &&
      stored.connectedSiteName === "BitLaunch" &&
      stored.coinSymbol === "BTC" &&
      stored.sponsorFeeFiatMinor === 1000 &&
      stored.totalBuyerPayableFiatMinor === 86_000 &&
      "estimatedNetworkFeeInr" in stored &&
      (stored.estimatedNetworkFeeInr === null || typeof stored.estimatedNetworkFeeInr === "number") &&
      /VDA TDS/.test(stored.taxNote ?? ""),
    stored ? `${where} · network fee estimate ${stored.estimatedNetworkFeeInr === null ? "n/a" : `₹${stored.estimatedNetworkFeeInr}`}` : `not found in ${where}`,
  );
  const listed = (await api("/api/orders?scope=desk")).json?.open?.find((x) => x.id === o.id);
  check(
    NODES.market,
    "  Sponsor Desk shows the site and the ₹10 tip (₹860 from the buyer), never the buyer's name",
    listed?.site?.url === "https://bitlaunch.io" && listed.fees?.sponsorFeeFormatted === "₹10" && listed.fees?.totalBuyerPayableFormatted === "₹860" && !JSON.stringify(listed).includes("Meera"),
  );
  const r = await runLifecycle(o, key, sponsor, cloudnode, "BTC");
  check(NODES.market, `  OPEN → ${LIFECYCLE}, each step verified on-chain`, r.statuses.join(" → ") === LIFECYCLE, r.statuses.join(" → "));
  check(NODES.market, "  Relay cloudnode.ai received exactly the locked BTC", r.gained === BigInt(o.tokenAmountWei), `+${weiText(r.gained, "BTC")} · escrow #${r.lock.escrowId}`);
  check(
    NODES.market,
    `  Relay trust ${r.fresh ? "+1 (first release from this sponsor)" : "unchanged (this sponsor already released to it)"}, unlock code for the buyer`,
    r.trustAfter === r.trustBefore + (r.fresh ? 1n : 0n) && r.done?.release?.trustIncremented === r.fresh && /^PULSE-/.test(r.done?.unlockCode ?? ""),
    `${r.trustBefore} → ${r.trustAfter}`,
  );
  marketOrder = { id: o.id, key, releaseTx: r.releaseTx };
});
await guard(NODES.market, "/pay pages", async () => {
  for (const [handle, address] of [
    ["cloudnode", cloudnode],
    ["globalpass", globalpass],
  ]) {
    const page = await api(`/pay/${handle}.ai`);
    const shown = trustOnPayPage(page.text);
    const onChain = Number(await read("trustScore", [address]));
    check(NODES.market, `/pay/${handle}.ai: opted-in merchant with its live trust score`, page.status === 200 && shown === onChain && visibleHtml(page.text).includes(`${handle}.ai`), `Trust ${shown} (on-chain ${onChain})`);
  }
});
await guard(NODES.market, "Legacy order", async () => {
  if (serverCfg.json?.orderStorage !== "mongodb" || !marketOrder) {
    console.log("  skip  legacy-record check (needs the MongoDB store and the connected-site order)");
    return;
  }
  const coll = (await mongoDb()).collection("guest_orders");
  const ref = await coll.findOne({ orderId: marketOrder.id }, { projection: { _id: 0, instance: 1, hub: 1, chainId: 1 } });
  let id = null;
  for (let i = 0; i < 20 && !id; i++) {
    const candidate = `AP-${900_000 + Math.floor(Math.random() * 99_999)}`;
    if (!(await coll.findOne({ orderId: candidate }, { projection: { _id: 1 } }))) id = candidate;
  }
  const now = Date.now();
  // The shape orders had before this upgrade: no fee lines, no coinSymbol, no connected site.
  await coll.insertOne({
    orderId: id,
    instance: ref.instance,
    createdAt: now,
    updatedAt: now,
    chainId: ref.chainId,
    hub: ref.hub,
    itemId: "prompt-pack",
    itemName: "AI Prompt Engineering Pack",
    deliverable: "Prompt pack download",
    buyerName: null,
    buyerKeyHash: createHash("sha256").update(randomBytes(16)).digest("hex"),
    fiat: "INR",
    fiatCurrencyHex: "0x494e52",
    fiatAmountMinor: "85000",
    token: "USDT",
    tokenAddress: USDT,
    tokenAmountWei: (10n * E18).toString(),
    usdValueE8: "1000000000",
    merchantAddress: chai,
    merchantHandle: "chai.ai",
    status: "OPEN",
    unlockCode: "PULSE-TEST-LEGA-CYXX",
  });
  try {
    const r = await api(`/api/orders/${id}`);
    const v = r.json?.order;
    const page = await api(`/order/${id}`);
    check(
      NODES.market,
      "An order stored before the upgrade (no fee or coin fields) still loads: fees null, USDT, page 200",
      r.status === 200 && v?.fees === null && v?.site === null && v?.token === "USDT" && v?.coinSymbol === "USDT" && v?.tokenAmountFormatted === "10 USDT" && page.status === 200,
      `${id} · HTTP ${r.status} · fees ${JSON.stringify(v?.fees)} · ${v?.tokenAmountFormatted} · page ${page.status}`,
    );
  } finally {
    await coll.deleteOne({ orderId: id });
  }
});

// ───────────────────────────── 6. receipts + trust ─────────────────────────────

section(NODES.n6);
const receiptCases = [
  ["Instant Pay", dry?.txs?.instant, "settled on-chain"],
  ["Escrow Release", dry?.txs?.escrowRelease, "released from escrow"],
  ["Split Bill", dry?.txs?.splitShare1, "split share settled"],
  ["Guest Checkout", e2e?.releaseTx, "paid via Guest Checkout"],
  ["Instant Pay in SOL", coinsTx.instant, "settled on-chain"],
  ["Connected-site escrow in BTC", marketOrder?.releaseTx, "paid via Guest Checkout"],
];
for (const [label, tx, headline] of receiptCases) {
  if (!tx) {
    check(NODES.n6, `/api/receipt ${label} → 200 PNG`, false, "no transaction from the earlier steps");
    continue;
  }
  const png = await fetchPng(`/api/receipt?tx=${tx}`);
  const page = await api(`/receipt?tx=${tx}`);
  check(
    NODES.n6,
    `/api/receipt ${label} → 200 PNG, page “${headline}”`,
    png.status === 200 && png.png && png.bytes > 10_000 && page.text.includes(headline),
    `${png.bytes} bytes`,
  );
}
if (dry) {
  const trust = await read("trustScore", [priya]);
  check(NODES.n6, "Escrow release raised the payee's soulbound trust (dry run #0 → priya.ai)", trust >= 1n, `priya.ai trust ${trust}`);
}

// ───────────────────────────── build + pages ─────────────────────────────

section(NODES.ui);
if (flag("--skip-build")) {
  console.log("  skip  npm run build (--skip-build)");
} else {
  const tsc = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["tsc", "--noEmit"], { cwd: WEB, encoding: "utf8" });
  const tsErrors = ((tsc.stdout ?? "") + (tsc.stderr ?? "")).match(/error TS\d+/g)?.length ?? 0;
  check(NODES.ui, "TypeScript: 0 errors (tsc --noEmit)", tsc.status === 0 && tsErrors === 0, `${tsErrors} errors`);
  const build = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], {
    cwd: WEB,
    encoding: "utf8",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    maxBuffer: 64 << 20,
  });
  const out = `${build.stdout}\n${build.stderr}`;
  check(NODES.ui, "npm run build (production build)", build.status === 0 && !/Type error|Failed to compile/.test(out), build.status === 0 ? "ok" : out.slice(-300));
}

async function launchChrome() {
  const bin =
    process.env.CHROME_PATH ||
    ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(existsSync);
  if (!bin || typeof WebSocket === "undefined") return null;
  const profile = mkdtempSync(join(tmpdir(), "anchorium-chrome-"));
  const proc = spawn(
    bin,
    ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--force-prefers-reduced-motion", "--hide-scrollbars", "about:blank"],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("Chrome didn't start")), 20_000);
    proc.stderr.on("data", (d) => {
      buf += d;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on("exit", (code) => reject(new Error(`Chrome exited (${code})`)));
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else {
      for (const fn of listeners) fn(msg);
    }
  };
  const cdp = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const on = (fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  };
  const close = () => {
    try {
      ws.close();
    } catch {
      /* closed */
    }
    proc.kill("SIGTERM");
    setTimeout(() => rmSync(profile, { recursive: true, force: true }), 800);
  };
  return { cdp, on, close };
}

const OVERFLOW_JS = "Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth";

/** A small page driver for the flows: waits, clicks (first enabled match), React-safe input fills, PIN keypad taps. */
function pageDriver(evaluate) {
  const q = JSON.stringify;
  const d = {
    evaluate,
    async waitFor(expression, what, timeout = 20_000) {
      const until = Date.now() + timeout;
      while (Date.now() < until) {
        const value = await evaluate(expression).catch(() => null);
        if (value) return value;
        await sleep(250);
      }
      throw new Error(`timed out waiting for ${what}`);
    },
    waitText: (text, timeout) => d.waitFor(`!!document.body && document.body.innerText.includes(${q(text)})`, `“${text}”`, timeout),
    click: (selector, text = "") =>
      d.waitFor(
        `(() => {
          const el = [...document.querySelectorAll(${q(selector)})].find((e) => !e.disabled && e.getAttribute("aria-disabled") !== "true" && e.innerText.includes(${q(text)}));
          if (!el) return false;
          el.scrollIntoView({ block: "center" });
          el.click();
          return true;
        })()`,
        `${selector}${text ? ` “${text}”` : ""} to be clickable`,
      ),
    fill: (selector, value) =>
      d.waitFor(
        `(() => {
          const el = document.querySelector(${q(selector)});
          if (!el || el.disabled) return false;
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${q(value)});
          el.dispatchEvent(new Event("input", { bubbles: true }));
          return true;
        })()`,
        `${selector} to accept input`,
      ),
    async pin(digits) {
      for (const digit of digits) await d.click(`[data-testid="auth-gate"] [data-pin-key="${digit}"]`);
    },
  };
  return d;
}

async function renderPage(browser, { path, width, height, mobile, connector, expect = [], setup, act }) {
  const { cdp, on } = browser;
  const { browserContextId } = await cdp("Target.createBrowserContext");
  const { targetId } = await cdp("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true });
  const errors = [];
  const off = on((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
    if (msg.method === "Runtime.consoleAPICalled" && ["error", "assert"].includes(msg.params.type)) {
      errors.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    }
    if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") errors.push(`${msg.params.entry.text} ${msg.params.entry.url ?? ""}`.trim());
  });
  const evaluate = async (expression) => (await cdp("Runtime.evaluate", { expression, returnByValue: true }, sessionId)).result?.value;
  try {
    await cdp("Runtime.enable", {}, sessionId);
    await cdp("Log.enable", {}, sessionId);
    await cdp("Page.enable", {}, sessionId);
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile }, sessionId);
    if (setup) await setup((method, params = {}) => cdp(method, params, sessionId));
    if (connector) {
      await cdp(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: `try { localStorage.setItem("wagmi.recentConnectorId", ${JSON.stringify(JSON.stringify(connector))}); } catch (e) {}` },
        sessionId,
      );
    }
    const loaded = new Promise((resolve) => {
      const stop = on((m) => {
        if (m.sessionId === sessionId && m.method === "Page.loadEventFired") {
          stop();
          resolve();
        }
      });
      setTimeout(resolve, 25_000);
    });
    await cdp("Page.navigate", { url: `${BASE}${path}` }, sessionId);
    await loaded;
    let text = "";
    const until = Date.now() + 15_000;
    while (Date.now() < until) {
      text = (await evaluate("document.body ? document.body.innerText : ''")) ?? "";
      if (expect.every((e) => text.includes(e))) break;
      await sleep(400);
    }
    await sleep(1_200);
    text = (await evaluate("document.body ? document.body.innerText : ''")) ?? text;
    const missing = expect.filter((e) => !text.includes(e));
    let overflow = await evaluate(OVERFLOW_JS);
    let flow = null;
    if (act) {
      try {
        flow = { ok: true, detail: (await act(pageDriver(evaluate))) ?? "" };
      } catch (error) {
        flow = { ok: false, detail: String(error?.message ?? error).slice(0, 240) };
      }
      await sleep(800);
      text = (await evaluate("document.body ? document.body.innerText : ''").catch(() => null)) ?? text;
      overflow = Math.max(overflow ?? 0, (await evaluate(OVERFLOW_JS).catch(() => 0)) ?? 0);
    }
    return { text, overflow, errors, missing, flow };
  } finally {
    off();
    await cdp("Target.disposeBrowserContext", { browserContextId }).catch(() => undefined);
  }
}

const VIEWPORTS = [
  { name: "390px", width: 390, height: 844, mobile: true },
  { name: "1280px", width: 1280, height: 860, mobile: false },
];
function pageProblems(r) {
  const banned = RESTRICTED.test(r.text) || /\bQR\b/.test(r.text);
  return [
    ...(r.errors.length ? [`console: ${r.errors[0].slice(0, 140)}`] : []),
    ...(r.overflow > 1 ? [`overflows by ${r.overflow}px`] : []),
    ...(r.missing.length ? [`missing “${r.missing[0]}”`] : []),
    ...(banned ? ["restricted branding / QR text"] : []),
    ...(r.flow && !r.flow.ok ? [r.flow.detail] : []),
  ];
}

// The Settlement Breakdown must show every line before the buyer can confirm.
const FEE_ROWS = ["fee-item", "fee-sponsor", "fee-network", "fee-tax", "fee-total", "protocol-fee-badge", "tax-note"];
const BREAKDOWN_TEXT = ["Sponsor Convenience Fee", "Anchorium Pulse Protocol Fee: ₹0", "Covered by Sponsor", "₹0 Gas Fee for Buyer", "Platform Tax / GST", "VDA TDS"];
async function reviewBreakdown(page, total) {
  await page.waitFor(`(document.querySelector('[data-testid="fee-total"]')?.innerText ?? "").includes(${JSON.stringify(total)})`, `a breakdown total of ${total}`, 30_000);
  const sheet = await page.evaluate(`document.querySelector('[data-testid="settlement-breakdown"]')?.innerText ?? ""`);
  const rows = await page.evaluate(`${JSON.stringify(FEE_ROWS)}.filter((id) => !document.querySelector('[data-testid="' + id + '"]'))`);
  const lacking = [...(rows ?? []), ...BREAKDOWN_TEXT.filter((t) => !sheet.includes(t)).map((t) => `“${t}”`)];
  if (lacking.length) throw new Error(`the breakdown lacks ${lacking.join(", ")}`);
  return sheet;
}
async function openGate(page, total) {
  await page.waitFor(`!!document.querySelector('[data-testid="auth-gate"] [data-pin-key="1"]:not([disabled])')`, "the PIN keypad");
  const gate = await page.evaluate(`document.querySelector('[data-testid="auth-gate"]')?.innerText ?? ""`);
  if (total && !gate.includes(total)) throw new Error(`the Touch ID / PIN gate summary lacks ${total}`);
  return gate;
}
async function confirmWithPin(page, total, { wrongFirst = false } = {}) {
  await page.click('[data-testid="breakdown-confirm"]');
  const gate = await openGate(page, total);
  if (!gate.includes("Local demo PIN: 1234")) throw new Error("the gate lacks the “Local demo PIN: 1234” chip");
  if (wrongFirst) {
    await page.pin("0000");
    await page.waitFor(`(document.querySelector('[data-testid="auth-message"]')?.innerText ?? "").includes("Wrong PIN")`, "“Wrong PIN” after 0000");
    if (!(await page.evaluate(`location.pathname === "/checkout"`))) throw new Error("a wrong PIN let the order through");
  }
  await page.pin("1234");
}
async function landOnOrder(page, texts) {
  await page.waitFor(`/^\\/order\\/AP-\\d+$/.test(location.pathname)`, "the order page", 30_000);
  for (const t of texts) await page.waitText(t, 20_000);
  return page.evaluate("location.pathname.split('/').pop()");
}
const coinTiles = async (page) => {
  const n = await page.evaluate(`document.querySelector('[data-testid="coin-picker"]')?.querySelectorAll("[data-coin]").length ?? 0`);
  if (n !== 7) throw new Error(`the coin picker shows ${n} coins, not 7`);
  const line = await page.evaluate(`document.querySelector('[data-testid="item-conversion"]')?.innerText ?? ""`);
  return `7 coin tiles${line ? ` · ${line}` : ""}`;
};

if (flag("--skip-browser")) {
  console.log("  skip  page sweep (--skip-browser)");
} else {
  let browser = null;
  try {
    browser = await launchChrome();
  } catch (error) {
    console.log(`  skip  page sweep: ${explain(error)}`);
  }
  if (!browser) {
    check(NODES.ui, "Headless Chrome page sweep", false, "Chrome not found (set CHROME_PATH or pass --skip-browser)");
  } else {
    const trust = e2e?.trustAfter ?? Number(await read("trustScore", [chai]));
    const cloudTrust = Number(await read("trustScore", [cloudnode]));
    // An open order with fees, so the Sponsor Desk shows the convenience tip.
    await post("/api/orders", { itemId: "gpu-pass", fiat: "INR", token: "USDT" }).catch(() => null);
    const pages = [
      { path: "/", expect: ["Pay any .ai name in rupees, safely.", "Try it", "Split a chai", "Instant Pay", "Smart Escrow", "Split Bill", "How it works", "Guest Checkout via a peer sponsor"], act: coinTiles },
      { path: "/profile", connector: `anvil-${MERCHANT.index}`, expect: [`Trust ${trust}`, `${MERCHANT.handle}.ai`, "Payment security", "Change PIN"] },
      {
        path: "/checkout",
        expect: ["No Crypto Wallet? Pay via Verified Peer Sponsor", "Non-custodial", "AI Prompt Engineering Pack", "Verified Merchants", "Connect Any Crypto Website", "cloudnode.ai", "globalpass.ai"],
        act: coinTiles,
      },
      { path: "/checkout#connect", expect: ["Crypto Checkout · No Local Bank Rails", "Visit Site ↗", "BitLaunch", "CryptoRefills", "Demo Settlement Relay"] },
      { path: "/sponsor", connector: `anvil-${PRIYA.index}`, expect: ["Sponsor Desk", "Open orders", "Verified Sponsored Fulfillments", "Your Convenience Tip"] },
      ...(e2e
        ? [{ path: `/order/${e2e.id}#k=${encodeURIComponent(e2e.key)}`, label: `/order/${e2e.id}`, expect: ["Settled On-Chain", "PULSE-", "+1 Soulbound Trust Score", "Settlement breakdown"] }]
        : []),
      ...(marketOrder
        ? [{ path: `/order/${marketOrder.id}#k=${encodeURIComponent(marketOrder.key)}`, label: `/order/${marketOrder.id} (BitLaunch, BTC)`, expect: ["Settled On-Chain", "Connected website", "BitLaunch", "₹860"] }]
        : []),
      { path: "/pay/chai.ai", expect: [`Trust ${trust}`, "chai.ai"] },
      { path: "/pay/cloudnode.ai", expect: [`Trust ${cloudTrust}`, "cloudnode.ai"] },
      { path: "/split/0", expect: ["Split"] },
      { path: "/start", expect: ["Start in 60 seconds", "What to expect", "seed phrase"] },
      { path: "/agents", expect: ["Developer Mode", "baw contract-call", "Turn on payments (opt in)"] },
      { path: "/escrow/0", expect: ["Escrow #0", "Timeline"] },
    ];
    const flows = [
      ...VIEWPORTS.map(({ name }) => ({
        vp: name,
        label: "Flow: Demo Shop item → Settlement Breakdown → wrong PIN refused → 1234 → order page (₹860)",
        path: "/checkout",
        expect: ["Verified Merchants", "AI Prompt Engineering Pack"],
        act: async (page) => {
          await page.click('[data-item="prompt-pack"] button', "Pay via Verified Peer Sponsor");
          await reviewBreakdown(page, "₹860");
          await confirmWithPin(page, "₹860", { wrongFirst: true });
          const id = await landOnOrder(page, ["Settlement breakdown", "₹860", "Anchorium Pulse Protocol Fee: ₹0"]);
          return `${id} · 0000 refused, 1234 accepted`;
        },
      })),
      ...VIEWPORTS.map(({ name }) => ({
        vp: name,
        label: "Flow: Connect Any Crypto Website → BitLaunch → BTC → breakdown → PIN 1234 → order page (₹860)",
        path: "/checkout#connect",
        expect: ["Connect Any Crypto Website", "Crypto Checkout · No Local Bank Rails", "Visit Site ↗"],
        act: async (page) => {
          await page.click('[data-preset="bitlaunch"] button', "Use this site");
          await page.waitFor(`document.querySelector("#site-url")?.value === "https://bitlaunch.io" && parseFloat(document.querySelector("#site-price")?.value ?? "") === 850`, "the BitLaunch preset to fill the form");
          await page.click('[data-testid="connect-form"] [data-coin="BTC"]');
          await page.waitFor(`(document.querySelector('[data-testid="connect-form"] [data-testid="quote-line"]')?.innerText ?? "").includes("BTC")`, "a live BTC quote line");
          await page.click('[data-testid="connect-pay"]');
          const sheet = await reviewBreakdown(page, "₹860");
          if (!sheet.includes("BitLaunch") || !sheet.includes("cloudnode.ai")) throw new Error("the breakdown lacks the website or its relay");
          await confirmWithPin(page, "₹860");
          const id = await landOnOrder(page, ["Connected website", "BitLaunch", "₹860"]);
          return `${id} · BitLaunch via cloudnode.ai`;
        },
      })),
      {
        vp: "1280px",
        label: "Flow: Touch ID (WebAuthn platform passkey, user verification required) → order page (₹430)",
        path: "/checkout",
        expect: ["Pro API Credits (1 Month)"],
        // A virtual platform authenticator (internal transport, user verification) stands in for Touch ID.
        setup: async (send) => {
          await send("WebAuthn.enable", { enableUI: false });
          await send("WebAuthn.addVirtualAuthenticator", {
            options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
          });
        },
        act: async (page) => {
          await page.click('[data-item="api-credits"] button', "Pay via Verified Peer Sponsor");
          await reviewBreakdown(page, "₹430");
          await page.click('[data-testid="breakdown-confirm"]');
          await openGate(page, "₹430");
          await page.click('[data-testid="auth-touchid"]', "Touch ID");
          const id = await landOnOrder(page, ["Settlement breakdown", "₹430"]);
          return `${id} · passkey enrolled, assertion verified (user present + verified, signature)`;
        },
      },
      {
        vp: "1280px",
        connector: `anvil-${MERCHANT.index}`,
        label: `Flow: Instant Pay ₹100 in SOL to cloudnode.ai as ${MERCHANT.handle}.ai (PIN 1234 → approve + pay on Anvil → receipt)`,
        path: "/",
        expect: ["Instant Pay"],
        act: async (page) => {
          const before = await coinBalance("SOL", cloudnode);
          await page.fill("#pay-to", "cloudnode.ai");
          await page.fill("#pay-amount", "100");
          await page.click('[data-coin="SOL"]');
          await page.waitFor(`[...document.querySelectorAll('[data-testid="quote-line"]')].some((q) => q.innerText.includes("SOL"))`, "a SOL quote");
          await page.click("button", "Pay ₹100 now");
          const gate = await openGate(page, "₹100");
          if (!gate.includes("cloudnode.ai") || !gate.includes("SOL")) throw new Error("the gate summary lacks the recipient or the SOL amount");
          await page.pin("1234");
          await page.waitFor(`[...document.querySelectorAll('[role="dialog"]')].some((d) => d.innerText.includes("Receipt"))`, "the receipt", 90_000);
          const gained = (await coinBalance("SOL", cloudnode)) - before;
          if (gained <= 0n) throw new Error("cloudnode.ai received no SOL");
          return `cloudnode.ai +${weiText(gained, "SOL")}`;
        },
      },
    ];
    try {
      for (const p of pages) {
        for (const vp of VIEWPORTS) {
          const r = await renderPage(browser, { ...p, ...vp });
          const problems = pageProblems(r);
          check(NODES.ui, `${p.label ?? p.path} @ ${vp.name}: renders, no console errors, no overflow`, !problems.length, problems.join("; ") || r.flow?.detail || "");
        }
      }
      for (const f of flows) {
        const vp = VIEWPORTS.find((v) => v.name === f.vp);
        const r = await renderPage(browser, { ...f, ...vp });
        const problems = pageProblems(r);
        check(NODES.ui, `${f.label} @ ${vp.name}`, !problems.length, problems.join("; ") || r.flow?.detail || "");
      }
    } finally {
      browser.close();
    }
  }
}

// ───────────────────────────── hygiene ─────────────────────────────

section(NODES.hyg);
const ignored = (p) => spawnSync("git", ["check-ignore", "-q", p], { cwd: ROOT }).status === 0;
for (const p of ["contracts/.env", "web/.env.local", "web/.data/orders.json"]) check(NODES.hyg, `${p} is gitignored`, ignored(p));
const guestFiles = [
  "web/src/components/checkout-view.tsx",
  "web/src/components/order-tracker.tsx",
  "web/src/components/sponsor-desk.tsx",
  "web/src/components/role-switcher.tsx",
  "web/src/components/how-it-works.tsx",
  "web/src/lib/catalog.ts",
  "web/src/lib/orders-shared.ts",
];
// Everything the Settlement Breakdown, Touch ID / PIN, seven-coin and connected-site work added or changed.
const upgradeFiles = [
  "web/src/components/fee-breakdown.tsx",
  "web/src/components/auth-gate-modal.tsx",
  "web/src/components/form-parts.tsx",
  "web/src/components/instant-pay-form.tsx",
  "web/src/components/escrow-form.tsx",
  "web/src/components/split-form.tsx",
  "web/src/components/split-view.tsx",
  "web/src/components/my-escrows.tsx",
  "web/src/components/profile-view.tsx",
  "web/src/components/navbar.tsx",
  "web/src/components/app-shell.tsx",
  "web/src/components/dashboard/rails.tsx",
  "web/src/app/layout.tsx",
  "web/src/lib/coins.ts",
  "web/src/lib/connect-sites.ts",
  "web/src/lib/fees.ts",
  "web/src/lib/payment-auth.ts",
];
const uiFiles = [...guestFiles, ...upgradeFiles];
const source = (f) => readFileSync(join(ROOT, f), "utf8");
/** Code minus comments (block, JSX and line comments; the // in https:// stays). */
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\w])\/\/[^\n]*/g, "$1");
const flagged = uiFiles.filter((f) => RESTRICTED.test(source(f)) || /\bqr\b/i.test(source(f)));
check(NODES.hyg, "Checkout, breakdown, Touch ID / PIN and coin UI: no restricted branding, no QR codes", !flagged.length, flagged.join(", ") || `${uiFiles.length} files`);
const asksForSecrets = uiFiles.filter((f) =>
  /\b(enter|paste|type|import|scan|share)\b[^.\n]{0,30}\b(seed phrase|recovery phrase|secret phrase|private key|mnemonic)/i.test(stripComments(source(f))),
);
check(NODES.hyg, "No screen asks for a seed phrase or private key (Touch ID / PIN is a local device check)", !asksForSecrets.length, asksForSecrets.join(", "));

// Fees: the only charges are the sponsor's convenience fee and the chain network fee the sponsor covers; the protocol
// fee is only ever shown as zero, no percentage fee exists, and nothing promises yield or returns.
const flowFiles = [...uiFiles, "web/src/lib/orders.server.ts", "web/src/lib/orderStore.ts", "web/src/lib/quote.server.ts", "web/src/lib/pricing.server.ts"];
const proseOnly = (s) =>
  stripComments(s)
    .replace(/(?:\.\.\.|\??\.)\s*fees?\b/gi, " ") // o.fees, o?.fees, ...fees
    .replace(/\[\s*["']fees?["']\s*\]/gi, " ") // OrderView["fees"]
    .replace(/\bfees?(?=\s*(?:[:,)\]}=]|\?\.|\?\s|\.\w|&&|\|\|)|$)/gim, " ") // fees: fees, fees.x fees ? fees &&
    .replace(/[\w/@.-]*\bfees?-[\w-]+|[\w-]+-fees?\b|["'][./@\w-]*\/fees["']/gi, " "); // fee-breakdown ids, ./fees imports
const ZERO_VALUE = /(?:₹0|\$0|€0|\b0\s*%|\{zero\}|protocolFeeFormatted|platformTaxFormatted)/;
const feeOrYield = flowFiles.flatMap((f) => {
  const text = proseOnly(source(f));
  const out = [];
  for (const m of text.matchAll(/\bfees?\b/gi)) {
    const before = text.slice(Math.max(0, m.index - 60), m.index).split(/[.\n>"`]/).pop();
    const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 80).split("\n")[0];
    const allowed =
      /\b(no|zero)\b/i.test(before) || /\b(convenience|network|gas)\s*$/i.test(before) || (/\b(protocol|pulse)\s*$/i.test(before) && ZERO_VALUE.test(rest.slice(0, 50)));
    const near = before + m[0] + rest.split(/[<"`]/)[0];
    const percent = /\d+(?:\.\d+)?\s*%/.test(near) && !/(?:^|[^\d.])0\s*%/.test(near);
    if (!allowed || percent) out.push(`${f.split("/").pop()}: ${(before + m[0] + rest).trim().slice(0, 90)}`);
  }
  for (const m of text.matchAll(/\b(APY|APR|yield|interest|guaranteed returns?)\b/gi)) {
    const before = text.slice(Math.max(0, m.index - 40), m.index).split(/[.\n>"`]/).pop();
    if (!/\b(no|zero|never|not)\b/i.test(before)) out.push(`${f.split("/").pop()}: ${(before + m[0]).trim()}`);
  }
  return out;
});
check(
  NODES.hyg,
  "Fees: only the sponsor's convenience fee and the network fee it covers; protocol fee always ₹0; no % fees, no yield",
  !feeOrYield.length,
  feeOrYield[0] ?? `${flowFiles.length} files`,
);
const feesSrc = source("web/src/lib/fees.ts");
check(
  NODES.hyg,
  "fees.ts hard-codes the protocol fee and platform tax at zero",
  feesSrc.includes("protocolFeeFormatted: formatFiatMinor(0, p.fiat)") && feesSrc.includes("platformTaxFormatted: formatFiatMinor(0, p.fiat)"),
);
{
  const diff = spawnSync("git", ["diff", "--quiet", "HEAD", "--", "contracts/src/AgentPayHub.sol"], { cwd: ROOT });
  const status = spawnSync("git", ["status", "--porcelain", "--", "contracts/src/AgentPayHub.sol"], { cwd: ROOT, encoding: "utf8" });
  check(NODES.hyg, "contracts/src/AgentPayHub.sol untouched (git diff HEAD is empty)", diff.status === 0 && !status.stdout.trim());
}

// Secrets: nothing committable (tracked, or untracked and not ignored) may hold a connection string with credentials,
// a PEM or API key, a private key other than Anvil's public dev keys, or the configured MongoDB URI.
{
  const files = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" })
    .stdout.split("\0")
    .filter((f) => f && existsSync(join(ROOT, f)));
  const envFiles = files.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith(".env.example"));
  check(NODES.hyg, "No .env file is tracked or committable (only .env.example)", !envFiles.length, envFiles.join(", ") || files.filter((f) => f.endsWith(".env.example")).join(", "));
  const devAccounts = new Set((await pub.request({ method: "eth_accounts" })).map((a) => a.toLowerCase()));
  const devKey = (hex) => {
    try {
      return !!viemAccounts && devAccounts.has(viemAccounts.privateKeyToAccount(`0x${hex}`).address.toLowerCase());
    } catch {
      return false;
    }
  };
  const local = readEnvLocal();
  const secretParts = [process.env.MONGODB_URI, local.MONGODB_URI]
    .map((v) => v?.trim())
    .filter((v) => v && v.length > 12)
    .flatMap((uri) => {
      const password = /^[a-z+]+:\/\/[^:@/]+:([^@]+)@/i.exec(uri)?.[1];
      return [uri, ...(password && password.length >= 6 ? [password] : [])];
    });
  const PATTERNS = [
    ["connection string with credentials", /mongodb(?:\+srv)?:\/\/[^\s:@/"'`<>]+:[^\s@"'`<>]+@/i],
    ["PEM private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ["API token", /\b(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:live|proj|ant)-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})/],
  ];
  const hits = [];
  for (const f of files) {
    let text;
    try {
      if (statSync(join(ROOT, f)).size > 2_000_000) continue;
      text = readFileSync(join(ROOT, f), "utf8");
    } catch {
      continue;
    }
    for (const [what, re] of PATTERNS) if (re.test(text)) hits.push(`${f} (${what})`);
    for (const m of text.matchAll(/(?:priv(?:ate)?[_ -]?key|secret|seed|mnemonic|_KEY)\b[^\n]{0,40}?\b(?:0x)?([0-9a-fA-F]{64})\b/gi)) {
      if (!devKey(m[1])) hits.push(`${f} (a 64-hex key that isn't an Anvil dev key)`);
    }
    if (secretParts.some((s) => text.includes(s))) hits.push(`${f} (holds the configured MongoDB credentials)`);
  }
  check(
    NODES.hyg,
    "No secrets in committable files (credentials, PEM / API keys, non-dev private keys, the configured MongoDB URI)",
    !hits.length,
    hits.slice(0, 3).join(", ") || `${files.length} files scanned`,
  );
}

rmSync(tmp, { recursive: true, force: true });

// ───────────────────────────── report ─────────────────────────────

const w = [36, 6];
console.log(`\nAnchorium Pulse · full architecture · Anvil ${chainId} · ${BASE}\n`);
console.log(` ${"Node".padEnd(w[0])} │ ${"Result".padEnd(w[1])} │ Checks`);
console.log(`${"─".repeat(w[0] + 2)}┼${"─".repeat(w[1] + 2)}┼${"─".repeat(10)}`);
for (const node of Object.values(NODES)) {
  const rows = results.filter((r) => r.node === node);
  if (!rows.length) continue;
  const passed = rows.filter((r) => r.ok).length;
  console.log(` ${node.padEnd(w[0])} │ ${(passed === rows.length ? "PASS" : "FAIL").padEnd(w[1])} │ ${passed}/${rows.length}`);
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log("\nFailed:");
  for (const f of failed) console.log(`  · [${f.node}] ${f.name}${f.detail ? ` · ${f.detail}` : ""}`);
}
console.log("\nBrowser demo (₹0, local only):\n  terminal 1:  anvil\n  terminal 2:  ./contracts/script/local-dev.sh && cd web && npm run dev\n  then open http://localhost:3000/checkout and use “Switch Local Anvil Role”.");
await mongo?.client.close().catch(() => undefined);
process.exit(failed.length ? 1 : 0);
