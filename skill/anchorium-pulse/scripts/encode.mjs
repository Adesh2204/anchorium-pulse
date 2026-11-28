#!/usr/bin/env node
// Encodes AgentPayHub calls and prints the exact `baw contract-call preview` command(s).
// Never signs or sends anything, and never needs a key.
//
//   node scripts/encode.mjs <function> [--flag value ...] [--from 0xWALLET] [--chain mainnet|local] [--hub 0x..] [--json]
//
// Functions:
//   activateProfile | deactivateProfile
//   payInstant      --recipient 0x.. --token <COIN> --amountWei N --fiat INR|USD|EUR --fiatMinor N [--memo ".."]
//   createEscrow    --payee 0x.. --token <COIN> --amountWei N (--hours H | --deadline UNIX) --fiat .. --fiatMinor N [--memo]
//   releaseEscrow | cancelEscrowByPayee | refundExpiredEscrow   --id N
//   createSplitBill --recipient 0x.. --token <COIN> --shareWei N --shares 2..50 (--hours H | --deadline UNIX)
//                   --fiat .. --fiatShareMinor N [--memo]
//   paySplitShare   --id N [--token <COIN> --shareWei N]   (or omit both to read them from the chain)
//   closeSplitBill  --id N
//   approve         --amountWei N [--token <COIN>]   (exact approval for the hub; USDT by default)
//
// <COIN> is NATIVE, USDT, USDC, BTC, SOL, NEAR, ETH or a token address. Every coin except NATIVE is two transactions:
// an exact approve of that token, then the hub call.
//   decodeTx        --tx 0xHASH              (prints the hub events of a mined transaction, e.g. the new split id)
import { createPublicClient, formatEther, http, parseEventLogs } from "viem";
import { BAW_EXECUTE, bawPreview, deadlineFromHours, encode, hubAbi, loadConfig, NATIVE, addr, tokenAddress, tokenSymbol } from "./lib.mjs";

function parseArgs(argv) {
  const [fn, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith("--")) throw new Error(`unexpected argument: ${a}`);
    const key = a.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) flags[key] = true;
    else {
      flags[key] = next;
      i++;
    }
  }
  return { fn, flags };
}

function need(flags, key) {
  const v = flags[key];
  if (v === undefined || v === true || v === "") throw new Error(`missing --${key}`);
  return v;
}

function deadlineOf(flags) {
  if (flags.deadline) return BigInt(flags.deadline);
  return deadlineFromHours(need(flags, "hours"));
}

function wei(flags, key) {
  const v = need(flags, key);
  if (!/^\d+$/.test(String(v))) throw new Error(`--${key} must be an integer amount in wei`);
  return BigInt(v);
}

function rangeCheck(deadline, minSec, maxSec, label) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (deadline < now + BigInt(minSec) || deadline > now + BigInt(maxSec)) {
    throw new Error(`${label} deadline must be between ${minSec / 3600}h and ${maxSec / 86400}d from now`);
  }
}

async function main() {
  const { fn, flags } = parseArgs(process.argv.slice(2));
  if (!fn || fn === "--help" || flags.help) {
    console.log("Usage: node scripts/encode.mjs <function> [flags]. See the header of this file for every function.");
    process.exit(fn ? 0 : 1);
  }
  const cfg = loadConfig({ chain: flags.chain === "local" ? "local" : "mainnet", hub: flags.hub, rpc: flags.rpc });
  const from = flags.from && flags.from !== true ? addr(flags.from, "from") : null;

  if (fn === "decodeTx") {
    const client = createPublicClient({ transport: http(cfg.rpcUrl) });
    const receipt = await client.getTransactionReceipt({ hash: need(flags, "tx") });
    const logs = parseEventLogs({ abi: hubAbi, logs: receipt.logs.filter((l) => !cfg.hub || l.address.toLowerCase() === cfg.hub.toLowerCase()) });
    const events = logs.map((l) => ({ event: l.eventName, args: l.args }));
    console.log(JSON.stringify({ status: receipt.status, block: receipt.blockNumber.toString(), events }, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
    return;
  }

  if (!cfg.hub) throw new Error("Hub address unknown: pass --hub 0x.., set ANCHORIUM_HUB, or deploy (contracts/deployments/<chainId>.json)");
  const hub = cfg.hub;
  const steps = [];
  const call = (label, data, value = 0n) => steps.push({ label, to: hub, value, data });
  // Every coin except NATIVE needs an exact approval of the token being paid, then the hub call.
  const tokenApprove = (token, amount) =>
    steps.push({ label: `Approve exact ${tokenSymbol(token, cfg)} amount`, to: token, value: 0n, data: encode.approve({ spender: hub, amount }) });

  switch (fn) {
    case "activateProfile":
      call("Activate profile", encode.activateProfile());
      break;
    case "deactivateProfile":
      call("Deactivate profile", encode.deactivateProfile());
      break;
    case "payInstant": {
      const token = tokenAddress(flags.token, cfg);
      const amount = wei(flags, "amountWei");
      if (token !== NATIVE) tokenApprove(token, amount);
      const data = encode.payInstant({
        recipient: addr(flags.recipient, "recipient"),
        token,
        amount,
        fiat: String(need(flags, "fiat")).toUpperCase(),
        fiatMinor: need(flags, "fiatMinor"),
        memo: flags.memo === true ? "" : flags.memo ?? "",
      });
      call("Instant pay", data, token === NATIVE ? amount : 0n);
      break;
    }
    case "createEscrow": {
      const token = tokenAddress(flags.token, cfg);
      const amount = wei(flags, "amountWei");
      const deadline = deadlineOf(flags);
      rangeCheck(deadline, 3600, 90 * 86400, "Escrow");
      if (token !== NATIVE) tokenApprove(token, amount);
      const data = encode.createEscrow({
        payee: addr(flags.payee, "payee"),
        token,
        amount,
        deadline,
        fiat: String(need(flags, "fiat")).toUpperCase(),
        fiatMinor: need(flags, "fiatMinor"),
        memo: flags.memo === true ? "" : flags.memo ?? "",
      });
      call("Create escrow", data, token === NATIVE ? amount : 0n);
      break;
    }
    case "releaseEscrow":
    case "cancelEscrowByPayee":
    case "refundExpiredEscrow":
    case "closeSplitBill":
      call(fn, encode[fn]({ id: need(flags, "id") }));
      break;
    case "createSplitBill": {
      const shares = Number(need(flags, "shares"));
      if (!Number.isInteger(shares) || shares < 2 || shares > 50) throw new Error("--shares must be 2..50");
      const deadline = deadlineOf(flags);
      rangeCheck(deadline, 3600, 30 * 86400, "Split");
      const data = encode.createSplitBill({
        recipient: addr(flags.recipient, "recipient"),
        token: tokenAddress(flags.token, cfg),
        shareAmount: wei(flags, "shareWei"),
        totalShares: shares,
        deadline,
        fiat: String(need(flags, "fiat")).toUpperCase(),
        fiatShareMinor: need(flags, "fiatShareMinor"),
        memo: flags.memo === true ? "" : flags.memo ?? "",
      });
      call("Create split bill", data, 0n);
      break;
    }
    case "paySplitShare": {
      const id = need(flags, "id");
      let token = flags.token ? tokenAddress(flags.token, cfg) : null;
      let share = flags.shareWei ? wei(flags, "shareWei") : null;
      if (token === null || share === null) {
        const client = createPublicClient({ transport: http(cfg.rpcUrl) });
        const s = await client.readContract({ address: hub, abi: hubAbi, functionName: "getSplit", args: [BigInt(id)] });
        if (s.creator === NATIVE) throw new Error(`split #${id} does not exist`);
        if (s.closed) throw new Error(`split #${id} is closed`);
        token = s.token;
        share = s.shareAmount;
      }
      if (token !== NATIVE) tokenApprove(token, share);
      call(`Pay share of split #${id}`, encode.paySplitShare({ id }), token === NATIVE ? share : 0n);
      break;
    }
    case "approve":
      tokenApprove(tokenAddress(flags.token ?? "USDT", cfg), wei(flags, "amountWei"));
      break;
    default:
      throw new Error(`unknown function: ${fn}`);
  }

  const out = {
    chain: cfg.chain,
    chainId: cfg.chainId,
    hub,
    from: from ?? "<YOUR_AGENT_WALLET>",
    steps: steps.map((s) => ({ ...s, value: s.value.toString(), valueFormatted: formatEther(s.value), cli: bawPreview(s, from) })),
    execute: BAW_EXECUTE,
    note:
      cfg.chain === "local"
        ? "Local Anvil addresses: baw only targets BSC mainnet (56), so these commands are for reference."
        : "Run each preview, show the user the details, and execute only after an explicit yes.",
  };
  if (flags.json) {
    console.log(JSON.stringify(out, null, 2));
    return;
  }
  steps.forEach((s, i) => {
    console.log(`# Step ${i + 1}/${steps.length}: ${s.label}  (value ${formatEther(s.value)} = ${s.value} wei)`);
    console.log(bawPreview(s, from));
    console.log(`# after the preview succeeds AND the user confirms:\n${BAW_EXECUTE}\n`);
  });
  if (cfg.chain === "local") console.log(`# ${out.note}`);
}

main().catch((error) => {
  console.error(`encode.mjs: ${error.message}`);
  process.exit(1);
});
