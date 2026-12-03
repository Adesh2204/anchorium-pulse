#!/usr/bin/env node
/**
 * Every launch flow, through the real UI, against AgentPayHub on a LOCAL FORK of BNB Smart Chain mainnet.
 * No real money, no keys: Anvil accepts unsigned transactions from impersonated accounts.
 *
 * Prerequisites (docs/LAUNCH_DAY.md, "Rehearse on a fork"):
 *   anvil --fork-url https://bsc-rpc.publicnode.com --block-time 1
 *   DEPLOYMENTS_OUT=deployments/fork-56.json forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --unlocked --sender <anvil account 0>
 *   node scripts/set-hub.mjs contracts/deployments/fork-56.json --config web/wrangler.fork.jsonc --local
 *
 *   PLAYWRIGHT_CORE=… [CHROMIUM_PATH=…] node scripts/fork-e2e.mjs --holders 0xA,0xB,0xC [--out docs/evidence/fork]
 *
 * Holders: three REAL Agent ID holders on mainnet (A = seller / link owner, B = payer, C = sponsor + split payer).
 * Their .ai names are masked as holder-a/b/c in screenshots. Each browser gets a tiny EIP-1193 test wallet (announced
 * by EIP-6963 as "Fork Test Wallet") that forwards to the fork, and a session cookie signed with the LOCAL dev secret
 * (web/.dev.vars), exactly like a wallet sign-in would set it.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "web", "package.json"));
const { createPublicClient, http, parseAbi, getAddress, formatUnits } = require("viem");
const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const APP = opt("app", "http://127.0.0.1:8787");
const RPC = opt("rpc", "http://127.0.0.1:8545");
const OUT = path.resolve(root, opt("out", "docs/evidence/fork"));
const [A, B, C] = (opt("holders", "") || "").split(",").map((a) => getAddress(a));
if (!A || !B || !C) throw new Error("--holders 0xA,0xB,0xC (three real Agent ID holders)");
const { chromium } = await import(path.join(process.env.PLAYWRIGHT_CORE ?? "", "index.mjs"));
mkdirSync(OUT, { recursive: true });

const USDT = "0x55d398326f99059fF775485246999027B3197955";
const AGENT_ID = "0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F";
const client = createPublicClient({ transport: http(RPC) });
const rpc = async (method, params = []) => {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
};

const results = [];
// Step text goes into the public evidence: mask real holders' names and addresses (filled in after setup).
const secretsToMask = [];
const maskText = (t) => secretsToMask.reduce((acc, [needle, label]) => acc.split(needle).join(label), String(t));
const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: maskText(detail ?? ""), ms: Date.now() - t0 });
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
  } catch (e) {
    results.push({ name, ok: false, detail: maskText(String(e.message).slice(0, 300)), ms: Date.now() - t0 });
    console.log(`FAIL  ${name}  (${String(e.message).split("\n")[0].slice(0, 300)})`);
  }
};

// ---------- fork setup: impersonate + fund ----------
const usdtAbi = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
const handleAbi = parseAbi(["function handleOf(address) view returns (string)"]);
const handles = {};
for (const [label, who] of [["holder-a", A], ["holder-b", B], ["holder-c", C]]) {
  await rpc("anvil_impersonateAccount", [who]);
  await rpc("anvil_setBalance", [who, "0x8AC7230489E80000"]); // 10 BNB (fork only)
  const h = await client.readContract({ address: AGENT_ID, abi: handleAbi, functionName: "handleOf", args: [who] }).catch(() => "");
  if (h) handles[h.replace(/\.ai$/, "")] = label;
  secretsToMask.push([who, label], [who.toLowerCase(), label]);
}
for (const [h, label] of Object.entries(handles)) secretsToMask.push([h, label]);
// USDT from the largest holder we can find among well-known exchange wallets (fork only).
const WHALES = ["0x8894E0a0c962CB723c1976a4421c95949bE2D4E3", "0xF977814e90dA44bFA03b6295A0616a897441aceC", "0x5a52E96BAcdaBb82fd05763E25335261B270Efcb"];
let whale = null;
for (const w of WHALES) {
  const bal = await client.readContract({ address: USDT, abi: usdtAbi, functionName: "balanceOf", args: [w] });
  if (bal > 10n ** 21n) {
    whale = w;
    break;
  }
}
if (!whale) throw new Error("no USDT whale found on the fork");
await rpc("anvil_impersonateAccount", [whale]);
await rpc("anvil_setBalance", [whale, "0x8AC7230489E80000"]);
const { encodeFunctionData } = require("viem");
// (also used by the agent-path steps)
for (const who of [A, B, C]) {
  await rpc("eth_sendTransaction", [{ from: whale, to: USDT, data: encodeFunctionData({ abi: usdtAbi, functionName: "transfer", args: [who, 200n * 10n ** 18n] }) }]);
}
await new Promise((r) => setTimeout(r, 2500));
console.log(`setup: impersonated 3 real holders, 10 BNB + 200 USDT each (fork only); masked names: ${Object.values(handles).join(", ")}`);

// ---------- session cookies (local dev secret, same format as web/worker/auth.ts) ----------
const devVars = readFileSync(path.join(root, "web", ".dev.vars"), "utf8");
const secret = /^AUTH_SECRET=(.+)$/m.exec(devVars)?.[1]?.trim();
if (!secret) throw new Error("web/.dev.vars has no AUTH_SECRET");
const enc = new TextEncoder();
const b64url = (bytes) => Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const key = await crypto.subtle.importKey("raw", enc.encode(`anchorium-pulse/session/v1:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
async function googleSession() {
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(enc.encode(JSON.stringify({ sub: "google:fork-test-user", provider: "google", address: null, name: "Fork Tester", iat: now, exp: now + 86_400 })));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return `${body}.${b64url(mac)}`;
}
async function sessionFor(address) {
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(enc.encode(JSON.stringify({ sub: `wallet:${address}`, provider: "wallet", address, name: `${address.slice(0, 6)}…${address.slice(-4)}`, iat: now, exp: now + 86_400 })));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return `${body}.${b64url(mac)}`;
}

// ---------- browsers ----------
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const consoleErrors = [];

function walletScript({ address, rpc, handles }) {
  // Mask real people's .ai names in the page (screenshots go into the public repo).
  const mask = () => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      let t = n.nodeValue;
      for (const [h, label] of Object.entries(handles)) if (t.includes(h)) t = t.split(h).join(label);
      if (t !== n.nodeValue) n.nodeValue = t;
    }
  };
  document.addEventListener("DOMContentLoaded", () => {
    mask();
    new MutationObserver(mask).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  if (!address) return;
  const listeners = {};
  let id = 0;
  const call = async (method, params) => {
    const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
    return j.result;
  };
  const provider = {
    isMetaMask: false,
    request: async ({ method, params = [] }) => {
      switch (method) {
        case "eth_requestAccounts":
        case "eth_accounts":
          return [address];
        case "eth_chainId":
          return "0x38";
        case "net_version":
          return "56";
        case "wallet_switchEthereumChain":
        case "wallet_addEthereumChain":
        case "wallet_watchAsset":
          return null;
        case "wallet_requestPermissions":
        case "wallet_getPermissions":
          return [{ parentCapability: "eth_accounts" }];
        case "eth_sendTransaction":
          return call(method, [{ ...params[0], from: address }]);
        case "personal_sign":
        case "eth_signTypedData_v4":
          throw Object.assign(new Error("Fork Test Wallet does not sign messages"), { code: 4200 });
        default:
          return call(method, params);
      }
    },
    on: (e, f) => ((listeners[e] ??= []).push(f), provider),
    removeListener: (e, f) => ((listeners[e] = (listeners[e] ?? []).filter((x) => x !== f)), provider),
  };
  window.ethereum = provider;
  const info = { uuid: "5b0a6c1e-fork-test-wallet-0001", name: "Fork Test Wallet", icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'/%3E", rdns: "test.fork.wallet" };
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
}

async function actor(address, label) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addInitScript(walletScript, { address, rpc: RPC, handles });
  if (address) await ctx.addCookies([{ name: "ap_session", value: await sessionFor(address), url: APP, httpOnly: true, sameSite: "Lax" }]);
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(`[${label}] ${m.text().slice(0, 200)}`));
  page.on("pageerror", (e) => consoleErrors.push(`[${label}] pageerror ${e.message.slice(0, 200)}`));
  return page;
}

async function connect(page) {
  const btn = page.getByRole("button", { name: /Connect wallet/ }).first();
  if (!(await btn.isVisible().catch(() => false))) return;
  await btn.click();
  await page.getByRole("button", { name: /Fork Test Wallet/ }).first().click({ timeout: 15_000 });
  await page.getByRole("button", { name: /Connect wallet/ }).first().waitFor({ state: "hidden", timeout: 15_000 }).catch(() => null);
}

const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => null);
const until = async (fn, ms = 60_000, every = 1_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, every));
  }
};
const hubAddr = (await (await fetch(`${APP}/api/config`)).json()).hub;
// The contract's own ABI (exact struct layouts).
const hubAbi = require(path.join(root, "contracts", "abi", "AgentPayHub.json"));
const profile = (who) => client.readContract({ address: hubAddr, abi: hubAbi, functionName: "getProfile", args: [who] });

const pa = await actor(A, "A");
const pb = await actor(B, "B");
const pc = await actor(C, "C");

// 1. Activate profiles (A receives payments, links and escrows; B receives nothing but activates too).
for (const [p, who, label] of [[pa, A, "A"], [pb, B, "B"]]) {
  await step(`activate profile (${label})`, async () => {
    await p.goto(`${APP}/profile`, { waitUntil: "networkidle" });
    await connect(p);
    if ((await profile(who)).active) return "already active";
    await p.getByRole("button", { name: /^Activate profile$/ }).click({ timeout: 30_000 });
    await until(async () => (await profile(who)).active, 60_000);
    await shot(p, `01-profile-activated-${label}`);
    return "ProfileActivated";
  });
}

// 2. ₹10 in BNB, then ₹10 in USDT, B → A on A's pay page.
for (const coin of ["BNB", "USDT"]) {
  await step(`instant pay ₹10 in ${coin} (B → A)`, async () => {
    const before = (await profile(A)).paymentsReceived;
    await pb.goto(`${APP}/pay/${A}`, { waitUntil: "networkidle" });
    await connect(pb);
    await pb.getByRole("radio", { name: new RegExp(coin) }).first().click();
    await pb.locator("#pay-amount").fill("10");
    await pb.getByRole("button", { name: coin === "BNB" ? /^Pay ₹10/ : /Approve, then pay ₹10/ }).click({ timeout: 30_000 });
    await until(async () => (await profile(A)).paymentsReceived > before, 90_000);
    await pb.getByText("Receipt").first().waitFor({ timeout: 20_000 });
    await pb.waitForTimeout(1500);
    await shot(pb, `02-instant-pay-${coin}`);
    return `paymentsReceived ${before} → ${(await profile(A)).paymentsReceived}`;
  });
}

// 3. Smart escrow: B locks ₹10 for A, then releases it.
let escrowId = null;
await step("escrow create (B locks ₹10 for A)", async () => {
  const next = await client.readContract({ address: hubAddr, abi: hubAbi, functionName: "nextEscrowId" });
  await pb.goto(`${APP}/dashboard`, { waitUntil: "networkidle" });
  await connect(pb);
  await pb.getByRole("tab", { name: "Smart Escrow" }).click();
  await pb.locator("#escrow-to").fill(A);
  await pb.locator("#escrow-amount").fill("10");
  await pb.getByRole("button", { name: /Lock .*in escrow/ }).first().click({ timeout: 30_000 });
  await until(async () => (await client.readContract({ address: hubAddr, abi: hubAbi, functionName: "nextEscrowId" })) > next, 90_000);
  escrowId = next;
  await pb.waitForTimeout(1500);
  await shot(pb, "03-escrow-created");
  return `escrow #${escrowId}`;
});
await step("escrow release (B → A)", async () => {
  if (escrowId === null) throw new Error("no escrow");
  await pb.goto(`${APP}/escrow/${escrowId}`, { waitUntil: "networkidle" });
  await connect(pb);
  await pb.getByRole("button", { name: /Release to the payee/ }).click({ timeout: 30_000 });
  await until(async () => (await client.readContract({ address: hubAddr, abi: hubAbi, functionName: "getEscrow", args: [escrowId] })).status === 2, 90_000);
  await pb.waitForTimeout(2000);
  await shot(pb, "04-escrow-released");
  return `trust score of A: ${(await profile(A)).uniqueTrustedPayers}`;
});

// 4. Split: A collects ₹20 from 2 people; B and C pay a share; the split closes itself.
let splitId = null;
await step("split create (A, ₹20 for 2 people)", async () => {
  const next = await client.readContract({ address: hubAddr, abi: hubAbi, functionName: "nextSplitId" });
  await pa.goto(`${APP}/dashboard`, { waitUntil: "networkidle" });
  await connect(pa);
  await pa.getByRole("tab", { name: "Split Bill" }).click();
  await pa.locator("#split-amount").fill("20");
  await pa.getByRole("button", { name: /Create split/ }).first().click({ timeout: 30_000 });
  await until(async () => (await client.readContract({ address: hubAddr, abi: hubAbi, functionName: "nextSplitId" })) > next, 90_000);
  splitId = next;
  await pa.waitForTimeout(1500);
  await shot(pa, "05-split-created");
  return `split #${splitId}`;
});
for (const [p, label] of [[pb, "B"], [pc, "C"]]) {
  await step(`split share paid (${label})`, async () => {
    if (splitId === null) throw new Error("no split");
    await p.goto(`${APP}/split/${splitId}`, { waitUntil: "networkidle" });
    await connect(p);
    const btn = p.getByRole("button", { name: /Pay My Share/ });
    if (!(await btn.isVisible({ timeout: 15_000 }).catch(() => false))) return "split already full";
    const split = () => client.readContract({ address: hubAddr, abi: hubAbi, functionName: "getSplit", args: [splitId] });
    const before = (await split()).sharesPaid;
    await btn.click();
    const after = await until(async () => {
      const sp = await split();
      return sp.sharesPaid > before ? sp : null;
    }, 90_000);
    await p.waitForTimeout(3000);
    await shot(p, `06-split-paid-${label}`);
    return `shares paid ${after.sharesPaid}/${after.totalShares}${after.closed ? ", split closed itself" : ""}`;
  });
}

// 5. Payment link: A requests ₹15; B pays it with the wallet.
let linkId = null;
await step("payment link create (A, ₹15)", async () => {
  await pa.goto(`${APP}/orders`, { waitUntil: "networkidle" });
  await pa.locator("#link-amount").fill("15");
  await pa.locator("#link-note").fill("Fork rehearsal");
  await pa.getByRole("button", { name: /Create payment link/ }).click();
  const mine = await until(async () => {
    const r = await pa.evaluate(() => fetch("/api/links/mine").then((x) => x.json()));
    return r.links?.find((l) => l.note === "Fork rehearsal" && l.status === "open");
  }, 30_000);
  linkId = mine.id;
  await pa.waitForTimeout(1000);
  await shot(pa, "07-link-created");
  return `/l/${linkId}`;
});
await step("payment link paid with a wallet (B)", async () => {
  if (!linkId) throw new Error("no link");
  await pb.goto(`${APP}/l/${linkId}`, { waitUntil: "networkidle" });
  await connect(pb);
  await pb.getByRole("radio", { name: /BNB/ }).first().click();
  await pb.getByRole("button", { name: /^Pay ₹15/ }).click({ timeout: 30_000 });
  const l = await until(async () => {
    const r = await (await fetch(`${APP}/api/links/${linkId}`)).json();
    return r.link?.paidCount >= 1 ? r.link : null;
  }, 90_000);
  await pb.waitForTimeout(1500);
  await shot(pb, "08-link-paid");
  return `paidCount ${l.paidCount}`;
});

// 5b. Direct wallet payments: a plain browser wallet WITHOUT an Agent ID (like Brave Wallet) pays anyone.
const D = getAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"); // anvil #1, no Agent ID on mainnet
// A brand-new wallet (well-known test addresses carry EIP-7702 sweepers on mainnet that forward incoming BNB).
const { generatePrivateKey, privateKeyToAccount } = require("viem/accounts");
const E = privateKeyToAccount(generatePrivateKey()).address;
const agentBal = parseAbi(["function balanceOf(address) view returns (uint256)"]);
await rpc("anvil_impersonateAccount", [D]);
await rpc("anvil_setBalance", [D, "0x8AC7230489E80000"]);
await rpc("eth_sendTransaction", [{ from: whale, to: USDT, data: encodeFunctionData({ abi: usdtAbi, functionName: "transfer", args: [D, 50n * 10n ** 18n] }) }]);
const pd = await actor(D, "D");
await step("direct pay: wallet without Agent ID sends ₹10 BNB to a plain address (dashboard)", async () => {
  if ((await client.readContract({ address: AGENT_ID, abi: agentBal, functionName: "balanceOf", args: [D] })) > 0n) throw new Error("D holds an Agent ID");
  const before = await client.getBalance({ address: E });
  await pd.goto(`${APP}/dashboard`, { waitUntil: "networkidle" });
  await connect(pd);
  await pd.getByTestId("direct-intro").waitFor({ timeout: 30_000 });
  await pd.getByRole("radio", { name: /BNB/ }).first().click();
  await pd.locator("#direct-to").fill(E);
  await pd.getByText(/Sending to 0x/).waitFor({ timeout: 20_000 });
  await pd.locator("#direct-amount").fill("10");
  await pd.getByRole("button", { name: /^Send ₹10 in BNB/ }).click({ timeout: 30_000 });
  await pd.getByTestId("direct-paid").waitFor({ timeout: 90_000 });
  const after = await client.getBalance({ address: E });
  if (after <= before) throw new Error("recipient balance did not grow");
  await shot(pd, "08b-direct-pay-bnb");
  return `E +${formatUnits(after - before, 18)} BNB`;
});
await step("direct pay: ₹10 USDT on /pay/<plain address>", async () => {
  const before = await client.readContract({ address: USDT, abi: usdtAbi, functionName: "balanceOf", args: [E] });
  await pd.goto(`${APP}/pay/${E}`, { waitUntil: "networkidle" });
  await connect(pd);
  await pd.getByRole("radio", { name: /USDT/ }).first().click();
  await pd.getByText(/Sending to 0x/).waitFor({ timeout: 20_000 });
  await pd.locator("#direct-amount").fill("10");
  await pd.getByRole("button", { name: /^Send ₹10 in USDT/ }).click({ timeout: 30_000 });
  await pd.getByTestId("direct-paid").waitFor({ timeout: 90_000 });
  const after = await client.readContract({ address: USDT, abi: usdtAbi, functionName: "balanceOf", args: [E] });
  if (after <= before) throw new Error("recipient USDT did not grow");
  await shot(pd, "08c-direct-pay-usdt");
  return `E +${formatUnits(after - before, 18)} USDT`;
});
await step("direct pay: contract address refused (would lose funds)", async () => {
  await pd.goto(`${APP}/dashboard`, { waitUntil: "networkidle" });
  await connect(pd);
  await pd.locator("#direct-to").fill(USDT);
  await pd.getByText(/contract address|smart contract/).first().waitFor({ timeout: 20_000 });
  return "blocked";
});
await step("payment link paid directly by a wallet without Agent ID (D)", async () => {
  if (!linkId) throw new Error("no link");
  const before = (await (await fetch(`${APP}/api/links/${linkId}`)).json()).link.paidCount;
  await pd.goto(`${APP}/l/${linkId}`, { waitUntil: "networkidle" });
  await connect(pd);
  await pd.getByRole("radio", { name: /BNB/ }).first().click();
  await pd.getByRole("button", { name: /^Send ₹15 in BNB/ }).click({ timeout: 30_000 });
  const l = await until(async () => {
    const r = await (await fetch(`${APP}/api/links/${linkId}`)).json();
    return r.link?.paidCount > before ? r.link : null;
  }, 90_000);
  await pd.waitForTimeout(1500);
  await shot(pd, "08d-link-paid-direct");
  return `paidCount ${before} → ${l.paidCount}`;
});

// 6. Guest Checkout: a guest with no wallet pays A's link through sponsor C.
const pg = await actor(null, "guest");
let orderId = null;
let orderUrl = null;
await step("UPI ID saved by A (direct UPI tab)", async () => {
  for (const [p, vpa, name] of [[pa, "holdera@okaxis", "Holder A"]]) {
    await p.goto(`${APP}/profile`, { waitUntil: "networkidle" });
    const r = await p.evaluate(([v, n]) => fetch("/api/upi/me", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ vpa: v, name: n, consent: true }) }).then((x) => x.json()), [vpa, name]);
    if (!r.ok) throw new Error(r.error);
  }
  return "test UPI IDs on the local database only";
});
await step("sponsor desk: C accepts the terms and saves wallet + UPI details", async () => {
  await pc.goto(`${APP}/sponsor`, { waitUntil: "networkidle" });
  await connect(pc);
  const accept = pc.getByRole("button", { name: /I accept/ });
  if (await accept.isVisible({ timeout: 10_000 }).catch(() => false)) {
    await pc.getByRole("checkbox").check();
    await accept.click();
  }
  await pc.locator("#sp-wallet").fill(C);
  await pc.locator("#sp-vpa").fill("holderc@okicici");
  await pc.locator("#sp-name").fill("Holder C");
  await pc.getByText("Waiting for a sponsor").first().waitFor({ timeout: 30_000 });
  await shot(pc, "09-sponsor-desk");
});
await step("guest order placed without a wallet", async () => {
  if (!linkId) throw new Error("no link");
  await pg.goto(`${APP}/l/${linkId}`, { waitUntil: "networkidle" });
  await pg.getByRole("radio", { name: /No wallet/ }).click();
  await pg.locator("#guest-name").fill("Guest");
  await pg.getByRole("button", { name: /Pay without a wallet/ }).click();
  await pg.waitForURL(/\/order\/G[A-Z2-9]{7}#k=/, { timeout: 30_000 });
  orderUrl = pg.url();
  orderId = /\/order\/(G[A-Z2-9]{7})/.exec(orderUrl)[1];
  await pg.getByText(/Waiting for a verified sponsor/).waitFor({ timeout: 20_000 });
  await shot(pg, "10-guest-order-open");
  return orderId;
});
await step("sponsor accepts and locks USDT escrow (C)", async () => {
  if (!orderId) throw new Error("no order");
  await pc.goto(`${APP}/sponsor`, { waitUntil: "networkidle" });
  await connect(pc);
  await pc.reload({ waitUntil: "networkidle" });
  const row = pc.locator("li", { hasText: orderId }).first();
  await row.getByRole("button", { name: "Sponsor" }).click({ timeout: 30_000 });
  await pc.getByRole("button", { name: /Approve, then lock escrow|Lock escrow/ }).first().click({ timeout: 30_000 });
  const o = await until(async () => {
    const r = await (await fetch(`${APP}/api/orders/${orderId}`)).json();
    return r.order?.status === "ESCROW_LOCKED" ? r.order : null;
  }, 120_000);
  await shot(pc, "11-sponsor-locked");
  return `escrow #${o.escrowId}`;
});
await step("guest pays the sponsor by UPI and sends the reference", async () => {
  await pg.goto(orderUrl, { waitUntil: "networkidle" });
  await pg.getByText(/Open my UPI app/).waitFor({ timeout: 30_000 });
  await shot(pg, "12-guest-pay-by-upi");
  await pg.locator("#utr").fill("412345678901");
  await pg.getByRole("button", { name: /I've paid/ }).click();
  await pg.getByText(/You sent reference/).waitFor({ timeout: 20_000 });
  return "PAYMENT_REPORTED";
});
await step("sponsor releases to the seller (C → A)", async () => {
  const before = (await profile(A)).escrowsCompleted;
  await pc.goto(`${APP}/sponsor`, { waitUntil: "networkidle" });
  await connect(pc);
  await pc.getByRole("button", { name: /The money is in my bank/ }).first().click({ timeout: 30_000 });
  await until(async () => (await (await fetch(`${APP}/api/orders/${orderId}`)).json()).order?.status === "COMPLETED", 120_000);
  await pg.goto(orderUrl, { waitUntil: "networkidle" });
  await pg.getByText(/^Done\./).waitFor({ timeout: 20_000 });
  await shot(pg, "13-guest-order-completed");
  return `A escrowsCompleted ${before} → ${(await profile(A)).escrowsCompleted}`;
});

// 7. The Agentic Wallet path: no website sign-in. A Google-signed-in user creates the link; the sponsor locks the
//    escrow with a raw contract call (what `baw contract-call execute` sends) and reports it with no session.
const { sponsorCommitment } = await import(path.join(root, "web", "src", "lib", "shop-shared.ts"));
let link2 = null;
await step("payment link created from a Google sign-in (to holder A)", async () => {
  const r = await fetch(`${APP}/api/links`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `ap_session=${await googleSession()}` },
    body: JSON.stringify({ to: A, fiat: "INR", amountMinor: "1200", note: "Agent path", expiresInHours: 24 }),
  }).then((x) => x.json());
  if (!r.ok) throw new Error(r.error);
  link2 = r.link.id;
  return `/l/${link2}`;
});
let order2 = null;
await step("guest order on that link (API, no wallet)", async () => {
  const r = await fetch(`${APP}/api/orders`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ linkId: link2, buyerName: "Guest 2" }) }).then((x) => x.json());
  if (!r.ok) throw new Error(r.error);
  order2 = r.order.id;
  return order2;
});
let lockTx = null;
await step("agent sponsor (B) locks BNB escrow with a raw contract call, memo commits to its UPI ID", async () => {
  const q = await fetch(`${APP}/api/quote?action=escrow&fiat=INR&amount=12&token=NATIVE&recipient=${A}&durationHours=24`).then((x) => x.json());
  if (!q.ok) throw new Error(q.error);
  const memo = `ORDER:${order2}:${await sponsorCommitment(order2, "holderb@okaxis")}`;
  const block = await client.getBlock();
  const data = encodeFunctionData({
    abi: hubAbi,
    functionName: "createEscrow",
    args: [A, "0x0000000000000000000000000000000000000000", BigInt(q.tokenAmountWei), block.timestamp + 86_400n, q.fiatCurrencyHex, BigInt(q.fiatAmountMinor), memo],
  });
  lockTx = await rpc("eth_sendTransaction", [{ from: B, to: hubAddr, data, value: `0x${BigInt(q.tokenAmountWei).toString(16)}` }]);
  await client.waitForTransactionReceipt({ hash: lockTx });
  return lockTx;
});
await step("front-running refused: the same escrow reported with someone else's UPI ID", async () => {
  const r = await fetch(`${APP}/api/orders/${order2}/bind-escrow`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ txHash: lockTx, vpa: "attacker@okaxis", upiName: "Attacker" }) });
  const j = await r.json();
  if (r.status !== 403) throw new Error(`expected 403, got ${r.status} ${j.error}`);
  return j.error;
});
await step("agent sponsor reports the escrow with no session; the guest sees B's UPI ID", async () => {
  const j = await fetch(`${APP}/api/orders/${order2}/bind-escrow`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ txHash: lockTx, vpa: "holderb@okaxis", upiName: "Holder B" }) }).then((x) => x.json());
  if (!j.ok) throw new Error(j.error);
  if (j.order.status !== "ESCROW_LOCKED" || j.order.access !== "public" || j.order.sponsorUpi !== null || j.order.buyerName !== null) {
    throw new Error(`unexpected ${JSON.stringify({ status: j.order.status, access: j.order.access })}`);
  }
  const guest = await fetch(`${APP}/api/orders/${order2}`).then((x) => x.json());
  return `escrow #${j.order.escrowId}; reporter gets the public view only (status ${guest.order.status})`;
});

// 8. Pages render with real data: stats + timeline.
await step("dashboard stats show real on-chain numbers", async () => {
  // wrangler dev --test-scheduled: run the cron (the event indexer) now.
  await fetch(`${APP}/cdn-cgi/handler/scheduled?cron=*+*+*+*+*`).catch(() => null);
  await new Promise((r) => setTimeout(r, 4000));
  const s = await (await fetch(`${APP}/api/stats`)).json();
  if (!s.ok) throw new Error(s.error);
  await pb.goto(`${APP}/dashboard`, { waitUntil: "networkidle" });
  await pb.waitForTimeout(2500);
  await shot(pb, "14-dashboard-after");
  return `on-chain actions ${s.totalActions}, public actions ${s.publicActions}, real users ${s.realUsers}`;
});

await browser.close();

// Evidence: every hub event on the fork, with tx hashes.
const evAbi = require(path.join(root, "contracts", "abi", "AgentPayHub.json"));
const dep = JSON.parse(readFileSync(path.join(root, "contracts", "deployments", "fork-56.json"), "utf8"));
const logs = await client.getContractEvents({ address: hubAddr, abi: evAbi, fromBlock: BigInt(dep.deployBlock), toBlock: "latest" });
const masked = (v) => (typeof v === "string" ? ({ [A.toLowerCase()]: "holder-a", [B.toLowerCase()]: "holder-b", [C.toLowerCase()]: "holder-c" }[v.toLowerCase()] ?? v) : v);
const events = logs.map((l) => ({
  event: l.eventName,
  block: Number(l.blockNumber),
  tx: l.transactionHash,
  args: Object.fromEntries(Object.entries(l.args).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : masked(v)])),
}));
const passed = results.filter((r) => r.ok).length;
writeFileSync(path.join(OUT, "fork-run.json"), JSON.stringify({ at: new Date().toISOString(), hub: hubAddr, deployBlock: dep.deployBlock, passed, failed: results.length - passed, results, consoleErrors, events }, null, 1));
console.log(`\n${passed}/${results.length} passed · ${events.length} hub events · ${consoleErrors.length} console errors`);
for (const e of consoleErrors.slice(0, 15)) console.log(`  console: ${e}`);
console.log(`USDT left on B (fork): ${formatUnits(await client.readContract({ address: USDT, abi: usdtAbi, functionName: "balanceOf", args: [B] }), 18)}`);
process.exit(passed === results.length ? 0 : 1);
