#!/usr/bin/env node
// End-to-end dry run of the skill's calldata on a local Anvil chain (chain 31337, zero cost).
// Transactions go through eth_sendTransaction from Anvil's unlocked dev accounts: no private key is read or needed.
//
//   node scripts/test-dry-run.mjs [--revert] [--live-fx] [--out results.json]
//     --revert   snapshot the chain first and roll back at the end (repeatable runs)
//     --live-fx  use a live INR/USD rate instead of the fixed 88.5 test rate
//     --out      write the tx hashes + results as JSON (used by the smoke tests)
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, decodeErrorResult, erc20Abi, formatEther, http, parseEventLogs } from "viem";
import { foundry } from "viem/chains";
import { encode, fiatMinorToUsdE8, hubAbi, loadConfig, NATIVE, usdE8ToWei } from "./lib.mjs";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const outFile = argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : null;
const ENCODE_CLI = fileURLToPath(new URL("./encode.mjs", import.meta.url));

const cfg = loadConfig({ chain: "local" });
if (!cfg.deployment || !cfg.hub || !cfg.usdt) {
  console.error("contracts/deployments/31337.json not found. Start `anvil`, then run ./contracts/script/local-dev.sh");
  process.exit(1);
}
const accounts = (cfg.deployment.testAccounts ?? []).map((a) => a.address);
if (accounts.length < 3) {
  console.error("31337.json has fewer than 3 test accounts. Re-run ./contracts/script/local-dev.sh");
  process.exit(1);
}
const [A0, A1, A2] = accounts;
const hub = cfg.hub;
const usdt = cfg.usdt;
const chain = { ...foundry, rpcUrls: { default: { http: [cfg.rpcUrl] } } };
const pub = createPublicClient({ chain, transport: http(cfg.rpcUrl) });
const wallet = createWalletClient({ chain, transport: http(cfg.rpcUrl) });

const results = [];
const txs = {};
const fmt = (wei) => Number(formatEther(wei)).toPrecision(4);
const STATUS = ["None", "Open", "Released", "Refunded", "Cancelled"];
const record = (name, ok, expected, actual) => results.push({ name, ok: !!ok, expected: String(expected), actual: String(actual) });
const read = (functionName, args = []) => pub.readContract({ address: hub, abi: hubAbi, functionName, args });

function explain(error) {
  let e = error;
  for (let i = 0; i < 10 && e; i++) {
    const data = typeof e.data === "string" ? e.data : e.data?.data;
    if (typeof data === "string" && data.startsWith("0x") && data.length >= 10) {
      try {
        return `reverted: ${decodeErrorResult({ abi: [...hubAbi, ...erc20Abi], data }).errorName}`;
      } catch {
        /* keep walking */
      }
    }
    e = e.cause;
  }
  return error?.shortMessage ?? error?.message ?? String(error);
}

async function send(from, { to, data, value = 0n }) {
  await pub.call({ account: from, to, data, value }); // readable revert reasons before sending
  const hash = await wallet.sendTransaction({ account: from, to, data, value, chain });
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`transaction reverted: ${hash}`);
  return receipt;
}

async function chainNow() {
  const block = await pub.getBlock({ blockTag: "latest" });
  return Math.max(Math.floor(Date.now() / 1000), Number(block.timestamp));
}

async function step(name, fn) {
  try {
    await fn();
  } catch (error) {
    record(name, false, "no error", explain(error));
  }
}

async function inrPerUsd() {
  if (!flag("--live-fx")) return 88.5;
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(4000) });
    const j = await res.json();
    return typeof j?.rates?.INR === "number" ? j.rates.INR : 88.5;
  } catch {
    return 88.5;
  }
}

async function main() {
  const chainId = await pub.getChainId();
  const code = await pub.getCode({ address: hub });
  record("Anvil chain 31337 with the hub deployed", chainId === 31337 && !!code && code !== "0x", "31337 + bytecode", `${chainId} + ${code && code !== "0x" ? "bytecode" : "none"}`);
  if (chainId !== 31337) throw new Error("Refusing to run: not an Anvil chain (31337)");

  const snapshot = flag("--revert") ? await pub.request({ method: "evm_snapshot", params: [] }) : null;
  const [uniqueBefore] = await read("stats");
  const seenBefore = await Promise.all([A0, A1, A2].map((a) => read("seenUser", [a])));
  const expectedUnique = uniqueBefore + BigInt(seenBefore.filter((s) => !s).length);

  const fx = await inrPerUsd();
  let priceE8 = await read("quoteUsdValueE8", [NATIVE, 10n ** 18n]);
  if (priceE8 === 0n) priceE8 = 600n * 100_000_000n;

  // 1. #0 (chai.ai, the Demo Merchant) is opted in. local-dev.sh pre-activates it; the encode.mjs CLI's calldata
  //    must match the lib encoder, and is sent here only if the profile is somehow inactive.
  await step("#0 chai.ai profile active (encode.mjs calldata)", async () => {
    const cli = JSON.parse(execFileSync(process.execPath, [ENCODE_CLI, "activateProfile", "--chain", "local", "--json"], { encoding: "utf8" }));
    const data = cli.steps[0].data;
    if (data !== encode.activateProfile()) throw new Error("encode.mjs output differs from lib encoder");
    if (!(await read("getProfile", [A0])).active) await send(A0, { to: hub, data });
    const p0 = await read("getProfile", [A0]);
    record("#0 chai.ai profile active (encode.mjs calldata)", p0.active, "active", p0.active ? "active" : "inactive");
  });

  // 2. The AI agent flow: #1 pays chai.ai ₹50 in native (Instant Pay).
  await step("Instant pay ₹50 native #1 → chai.ai", async () => {
    const amount = usdE8ToWei(fiatMinorToUsdE8(5000n, fx), "NATIVE", priceE8);
    const before = await pub.getBalance({ address: A0 });
    const receipt = await send(A1, {
      to: hub,
      data: encode.payInstant({ recipient: A0, token: NATIVE, amount, fiat: "INR", fiatMinor: 5000, memo: "Dry run: chai" }),
      value: amount,
    });
    const after = await pub.getBalance({ address: A0 });
    const ev = parseEventLogs({ abi: hubAbi, logs: receipt.logs, eventName: "PaymentSent" })[0];
    txs.instant = receipt.transactionHash;
    record("Instant pay ₹50 native #1 → chai.ai", after - before === amount && ev?.args.amount === amount, `+${fmt(amount)} native`, `+${fmt(after - before)} native`);
  });

  // 3. Escrow 5 USDT #0 → #1 (approve + create), then release: #1's trust score +1. (Direction #0 → #1 on purpose:
  //    it leaves the #1 → #0 "first release" free for the Guest Checkout demo, where chai.ai gains its trust.)
  await step("Escrow 5 USDT #0 → #1 → release", async () => {
    const amount = usdE8ToWei(500_000_000n, "USDT", priceE8);
    const trustBefore = await read("trustScore", [A1]);
    const releasedBefore = await read("hasReleasedTo", [A0, A1]);
    await send(A0, { to: usdt, data: encode.approve({ spender: hub, amount }) });
    const deadline = BigInt((await chainNow()) + 24 * 3600);
    const created = await send(A0, {
      to: hub,
      data: encode.createEscrow({ payee: A1, token: usdt, amount, deadline, fiat: "USD", fiatMinor: 500, memo: "Dry run: escrow" }),
    });
    const ev = parseEventLogs({ abi: hubAbi, logs: created.logs, eventName: "EscrowCreated" })[0];
    const id = ev.args.id;
    txs.escrowCreate = created.transactionHash;
    const e = await read("getEscrow", [id]);
    record(`Escrow #${id} created (5 USDT, 24h)`, e.status === 1 && e.amount === amount, "Open, 5 USDT", `${STATUS[e.status]}, ${formatEther(e.amount)} USDT`);

    const usdtBefore = await pub.readContract({ address: usdt, abi: erc20Abi, functionName: "balanceOf", args: [A1] });
    const released = await send(A0, { to: hub, data: encode.releaseEscrow({ id }) });
    txs.escrowRelease = released.transactionHash;
    const trustAfter = await read("trustScore", [A1]);
    const expected = trustBefore + (releasedBefore ? 0n : 1n);
    record(`Release escrow #${id}: #1 trust score`, trustAfter === expected, `${trustBefore} → ${expected}`, `${trustBefore} → ${trustAfter}`);
    const usdtAfter = await pub.readContract({ address: usdt, abi: erc20Abi, functionName: "balanceOf", args: [A1] });
    record("Payee #1 received the 5 USDT", usdtAfter - usdtBefore === amount, "+5 USDT", `+${formatEther(usdtAfter - usdtBefore)} USDT`);
  });

  // 4. Split ₹200 ÷ 2 (native) created by #0 for #0; #1 and #2 pay → auto-close.
  await step("Split ₹200 ÷ 2, #1 + #2 pay, auto-close", async () => {
    const shareWei = usdE8ToWei(fiatMinorToUsdE8(10_000n, fx), "NATIVE", priceE8);
    const deadline = BigInt((await chainNow()) + 72 * 3600);
    const created = await send(A0, {
      to: hub,
      data: encode.createSplitBill({
        recipient: A0,
        token: NATIVE,
        shareAmount: shareWei,
        totalShares: 2,
        deadline,
        fiat: "INR",
        fiatShareMinor: 10_000,
        memo: "Dry run: dinner",
      }),
    });
    const id = parseEventLogs({ abi: hubAbi, logs: created.logs, eventName: "SplitCreated" })[0].args.id;
    txs.splitCreate = created.transactionHash;
    txs.splitId = id.toString();
    const r1 = await send(A1, { to: hub, data: encode.paySplitShare({ id }), value: shareWei });
    const r2 = await send(A2, { to: hub, data: encode.paySplitShare({ id }), value: shareWei });
    txs.splitShare1 = r1.transactionHash;
    txs.splitShare2 = r2.transactionHash;
    const closedEvent = parseEventLogs({ abi: hubAbi, logs: r2.logs, eventName: "SplitClosed" }).length === 1;
    const s = await read("getSplit", [id]);
    record(`Split #${id}: #1 + #2 pay, auto-close`, s.closed && s.sharesPaid === 2 && closedEvent, "2/2 paid, closed", `${s.sharesPaid}/${s.totalShares} paid, ${s.closed ? "closed" : "open"}`);
  });

  const [uniqueAfter, actionsAfter, volumeE8] = await read("stats");
  record("stats().uniqueUsers", uniqueAfter === expectedUnique, expectedUnique, uniqueAfter);

  if (snapshot) await pub.request({ method: "evm_revert", params: [snapshot] });

  const w = [4, 44, 22, 26, 6];
  const line = (cells) => cells.map((c, i) => ` ${String(c).padEnd(w[i]).slice(0, w[i])} `).join("│");
  console.log(`\nAnchorium Pulse skill dry run · Anvil ${chainId} · hub ${hub}${snapshot ? " · rolled back" : ""}`);
  console.log(`Test FX ₹${fx}/USD · native $${(Number(priceE8) / 1e8).toFixed(2)} (hub oracle)\n`);
  console.log(line(["#", "Check", "Expected", "Actual", "Result"]));
  console.log(w.map((n) => "─".repeat(n + 2)).join("┼"));
  results.forEach((r, i) => console.log(line([i + 1, r.name, r.expected, r.actual, r.ok ? "PASS" : "FAIL"])));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed · totalActions ${actionsAfter} · volume $${(Number(volumeE8) / 1e8).toFixed(2)}`);

  if (outFile) {
    writeFileSync(outFile, JSON.stringify({ hub, chainId, txs, results, rolledBack: !!snapshot }, null, 2));
    console.log(`Wrote ${outFile}`);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(`dry run failed: ${explain(error)}`);
  process.exit(1);
});
