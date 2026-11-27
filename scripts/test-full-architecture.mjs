#!/usr/bin/env node
// Anchorium Pulse: full architecture check (all six nodes + the Guest Checkout E2E) on local Anvil, chainId 31337.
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
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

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

// ───────────────────────────── results ─────────────────────────────

const NODES = {
  pre: "0 Preflight",
  n1: "1 User + AI agent",
  n2: "2 Skill (SKILL.md + encode.mjs)",
  n3: "3 Wallet execution",
  n4: "4 AgentPayHub contract",
  n5: "5 Agent ID (Option A) + price feed",
  n6: "6 Receipts + trust score",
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
if (!MERCHANT || !PRIYA || !RAVI) {
  console.error("31337.json lacks the chai / priya / ravi roles. Re-run ./contracts/script/local-dev.sh");
  process.exit(1);
}
const chai = getAddress(MERCHANT.address);
const priya = getAddress(PRIYA.address);
const ravi = getAddress(RAVI.address);

const chain = defineChain({ id: 31337, name: "Anvil", nativeCurrency: { name: "Test coin", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
const wallet = createWalletClient({ chain, transport: http(RPC) });
const read = (functionName, args = []) => pub.readContract({ address: HUB, abi: hubAbi, functionName, args });
const usdtBalance = (who) => pub.readContract({ address: USDT, abi: erc20Abi, functionName: "balanceOf", args: [who] });
const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
const E18 = 10n ** 18n;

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
const RESTRICTED = /\bUPI\b|\bBNB\b|binance/i;
const ORDER_RE = /^AP-\d{4,6}$/;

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
const [chaiActive, priyaHolder, raviProfile] = await Promise.all([read("getProfile", [chai]), read("isAgentHolder", [priya]), read("getProfile", [ravi])]);
check(NODES.pre, "Roles: chai.ai active merchant, priya.ai holder, ravi.ai never opted in", chaiActive.active && priyaHolder && !raviProfile.active);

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

const skillDoc = readFileSync(join(SKILL, "SKILL.md"), "utf8");
check(
  NODES.n2,
  "SKILL.md documents settings → preview → execute",
  ["baw wallet settings --json", "baw contract-call preview", "baw contract-call execute"].every((s) => skillDoc.includes(s)),
);

section(NODES.n1);
for (const fiat of ["INR", "USD", "EUR"]) {
  for (const token of ["NATIVE", "USDT"]) {
    await guard(NODES.n1, `quote ${fiat}/${token}`, async () => {
      const q = await api(`/api/quote?fiat=${fiat}&amount=50&token=${token}&action=pay&recipient=chai.ai`);
      const ok = q.status === 200 && q.json?.ok && BigInt(q.json.tokenAmountWei) > 0n && q.json.fiat === fiat;
      check(NODES.n1, `/api/quote ${fiat} → ${token} (Instant Pay to chai.ai)`, ok, ok ? `${q.json.fiatAmountFormatted} ≈ ${q.json.tokenAmountFormatted}` : `HTTP ${q.status}`);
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
  "Browser wallets connect via injected / EIP-6963, no QR or relay SDK",
  wagmiCfg.includes("multiInjectedProviderDiscovery: true") && !deps.some((d) => /qr|walletconnect|reown|web3modal/i.test(d)),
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

async function pickSponsor() {
  if (opt("--sponsor") === "priya") return { address: priya, handle: "priya", note: "priya.ai (forced)" };
  const accounts = (await pub.request({ method: "eth_accounts" })).map((a) => getAddress(a));
  for (let i = 3; i < accounts.length; i++) {
    const a = accounts[i];
    const holder = await read("isAgentHolder", [a]);
    if (holder && (await read("hasReleasedTo", [a, chai]))) continue;
    if (!holder) await send(a, { to: AGENT, data: encodeFunctionData({ abi: mockAgentAbi, functionName: "mint", args: [a, `e2e-sponsor-${i}`] }) });
    if ((await usdtBalance(a)) < 100n * E18) await send(a, { to: USDT, data: encodeFunctionData({ abi: mockUsdtAbi, functionName: "mint", args: [a, 1_000n * E18] }) });
    const handle = await pub.readContract({ address: AGENT, abi: mockAgentAbi, functionName: "handleOf", args: [a] });
    return { address: a, handle, note: `Anvil #${i} ${handle}.ai${holder ? "" : " (mock Agent ID + 1,000 mock USDT minted locally)"}` };
  }
  return { address: priya, handle: "priya", note: "priya.ai (no spare dev account left)" };
}

async function lockFor(order, sponsor, seconds = 2 * 3600) {
  const amount = BigInt(order.tokenAmountWei);
  if (order.token === "USDT") await send(sponsor, { to: USDT, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [HUB, amount] }) });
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
    "1 Guest order created → OPEN (₹850, 10 USDT, chai.ai)",
    created.status === 201 && o?.status === "OPEN" && ORDER_RE.test(o.id) && o.fiatAmountMinor === "85000" && o.tokenAmountWei === (10n * E18).toString() && same(o.merchant.address, chai) && !!key,
    o ? `${o.id} · ${o.fiatAmountFormatted} · ${o.tokenAmountFormatted}` : `HTTP ${created.status} ${created.json?.error}`,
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

// ───────────────────────────── 6. receipts + trust ─────────────────────────────

section(NODES.n6);
const receiptCases = [
  ["Instant Pay", dry?.txs?.instant, "settled on-chain"],
  ["Escrow Release", dry?.txs?.escrowRelease, "released from escrow"],
  ["Split Bill", dry?.txs?.splitShare1, "split share settled"],
  ["Guest Checkout", e2e?.releaseTx, "paid via Guest Checkout"],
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

async function renderPage(browser, { path, width, height, mobile, connector, expect = [] }) {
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
    const overflow = await evaluate("Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth");
    return { text, overflow, errors, missing: expect.filter((e) => !text.includes(e)) };
  } finally {
    off();
    await cdp("Target.disposeBrowserContext", { browserContextId }).catch(() => undefined);
  }
}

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
    const pages = [
      { path: "/", expect: ["Instant Pay", "Smart Escrow", "Split Bill", "How it works", "Guest Checkout via a peer sponsor"] },
      { path: "/profile", connector: `anvil-${MERCHANT.index}`, expect: [`Trust ${trust}`, `${MERCHANT.handle}.ai`] },
      { path: "/checkout", expect: ["No Crypto Wallet? Pay via Verified Peer Sponsor", "Non-custodial", "AI Prompt Engineering Pack"] },
      { path: "/sponsor", connector: `anvil-${PRIYA.index}`, expect: ["Sponsor Desk", "Open orders", "Verified Sponsored Fulfillments"] },
      ...(e2e ? [{ path: `/order/${e2e.id}#k=${encodeURIComponent(e2e.key)}`, label: `/order/${e2e.id}`, expect: ["Settled On-Chain", "PULSE-", "+1 Soulbound Trust Score"] }] : []),
      { path: "/pay/chai.ai", expect: [`Trust ${trust}`, "chai.ai"] },
      { path: "/split/0", expect: ["Split"] },
    ];
    try {
      for (const p of pages) {
        for (const vp of [
          { name: "390px", width: 390, height: 844, mobile: true },
          { name: "1280px", width: 1280, height: 860, mobile: false },
        ]) {
          const r = await renderPage(browser, { ...p, ...vp });
          const banned = RESTRICTED.test(r.text) || /\bQR\b/.test(r.text);
          const problems = [
            ...(r.errors.length ? [`console: ${r.errors[0].slice(0, 140)}`] : []),
            ...(r.overflow > 1 ? [`overflows by ${r.overflow}px`] : []),
            ...(r.missing.length ? [`missing “${r.missing[0]}”`] : []),
            ...(banned ? ["restricted branding / QR text"] : []),
          ];
          check(NODES.ui, `${p.label ?? p.path} @ ${vp.name}: renders, no console errors, no overflow`, !problems.length, problems.join("; "));
        }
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
const flagged = guestFiles.filter((f) => {
  const src = readFileSync(join(ROOT, f), "utf8");
  return RESTRICTED.test(src) || /\bqr\b/i.test(src);
});
check(NODES.hyg, "Guest Checkout UI: no restricted branding, no QR codes", !flagged.length, flagged.join(", "));
// Fees may only be mentioned as "no fees" / "zero protocol fees"; nothing may promise yield or returns.
const flowFiles = [...guestFiles, "web/src/lib/orders.server.ts", "web/src/lib/orderStore.ts"];
const feeOrYield = flowFiles.flatMap((f) => {
  const src = readFileSync(join(ROOT, f), "utf8");
  const fees = [...src.matchAll(/[^.\n>"]{0,40}\bfees?\b/gi)].map((m) => m[0]).filter((t) => !/\b(no|zero)\b[^.\n]*\bfees?$/i.test(t.trim()));
  const yields = [...src.matchAll(/\b(APY|APR|yield|interest|guaranteed returns?)\b/gi)].map((m) => m[0]);
  return [...fees, ...yields].map((t) => `${f.split("/").pop()}: ${t.trim()}`);
});
check(NODES.hyg, "No protocol fee or yield anywhere in the order flow", !feeOrYield.length, feeOrYield[0] ?? "fees only as “no fees / zero protocol fees”");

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
process.exit(failed.length ? 1 : 0);
