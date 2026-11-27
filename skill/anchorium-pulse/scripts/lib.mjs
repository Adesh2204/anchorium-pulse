// Shared helpers for the Anchorium Pulse skill: config, calldata encoders (matched 1:1 to the AgentPayHub ABI)
// and the Agentic Wallet CLI (baw) preview command. Used by encode.mjs and test-dry-run.mjs.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { encodeFunctionData, erc20Abi, getAddress, isAddress, stringToHex, zeroAddress } from "viem";

export const hubAbi = JSON.parse(readFileSync(fileURLToPath(new URL("../abi/AgentPayHub.json", import.meta.url)), "utf8"));

export const NATIVE = zeroAddress;
export const MAINNET = {
  chainId: 56,
  rpcUrl: "https://bsc-rpc.publicnode.com",
  agentId: "0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F",
  usdt: "0x55d398326f99059fF775485246999027B3197955",
};
export const FIATS = ["INR", "USD", "EUR"];
export const MAX_MEMO_BYTES = 64;

const DEPLOYMENTS_DIR = fileURLToPath(new URL("../../../contracts/deployments/", import.meta.url));

export function readDeployment(chainId) {
  const file = `${DEPLOYMENTS_DIR}${chainId}.json`;
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

/**
 * Resolves chain + addresses. Order: explicit flags, env (ANCHORIUM_HUB / ANCHORIUM_RPC_URL), then
 * contracts/deployments/<chainId>.json. `chain` is "mainnet" (56, default) or "local" (Anvil 31337).
 */
export function loadConfig({ chain = "mainnet", hub, rpc } = {}) {
  const local = chain === "local";
  const chainId = local ? 31337 : 56;
  const dep = readDeployment(chainId);
  const hubAddress = hub ?? process.env.ANCHORIUM_HUB ?? dep?.AgentPayHub ?? null;
  return {
    chain: local ? "local" : "mainnet",
    chainId,
    rpcUrl: rpc ?? process.env.ANCHORIUM_RPC_URL ?? dep?.rpcUrl ?? (local ? "http://127.0.0.1:8545" : MAINNET.rpcUrl),
    hub: hubAddress && isAddress(hubAddress) ? getAddress(hubAddress) : null,
    usdt: local ? dep?.usdt ?? null : MAINNET.usdt,
    agentId: local ? dep?.agentId ?? null : MAINNET.agentId,
    deployment: dep,
  };
}

export function fiatHex(code) {
  if (!FIATS.includes(code)) throw new Error(`fiat must be one of ${FIATS.join(", ")}`);
  return stringToHex(code, { size: 3 });
}

export function memoBytes(memo) {
  return new TextEncoder().encode(memo ?? "").length;
}

export function checkMemo(memo = "") {
  if (memoBytes(memo) > MAX_MEMO_BYTES) throw new Error(`memo is ${memoBytes(memo)} bytes; the limit is ${MAX_MEMO_BYTES}`);
  return memo;
}

export function addr(value, name) {
  if (!value || !isAddress(value)) throw new Error(`${name} must be a 0x address`);
  return getAddress(value);
}

export function tokenAddress(token, cfg) {
  const t = String(token ?? "NATIVE").toUpperCase();
  if (t === "NATIVE") return NATIVE;
  if (t === "USDT") {
    if (!cfg.usdt) throw new Error("USDT address unknown for this chain");
    return getAddress(cfg.usdt);
  }
  return addr(token, "token");
}

const enc = (functionName, args = []) => encodeFunctionData({ abi: hubAbi, functionName, args });

/** Calldata builders. Types follow viem: uint16 → number, uint64 / uint256 → bigint. */
export const encode = {
  activateProfile: () => enc("activateProfile"),
  deactivateProfile: () => enc("deactivateProfile"),
  payInstant: ({ recipient, token, amount, fiat, fiatMinor, memo = "" }) =>
    enc("payInstant", [recipient, token, BigInt(amount), fiatHex(fiat), BigInt(fiatMinor), checkMemo(memo)]),
  createEscrow: ({ payee, token, amount, deadline, fiat, fiatMinor, memo = "" }) =>
    enc("createEscrow", [payee, token, BigInt(amount), BigInt(deadline), fiatHex(fiat), BigInt(fiatMinor), checkMemo(memo)]),
  releaseEscrow: ({ id }) => enc("releaseEscrow", [BigInt(id)]),
  cancelEscrowByPayee: ({ id }) => enc("cancelEscrowByPayee", [BigInt(id)]),
  refundExpiredEscrow: ({ id }) => enc("refundExpiredEscrow", [BigInt(id)]),
  createSplitBill: ({ recipient, token, shareAmount, totalShares, deadline, fiat, fiatShareMinor, memo = "" }) =>
    enc("createSplitBill", [
      recipient,
      token,
      BigInt(shareAmount),
      Number(totalShares),
      BigInt(deadline),
      fiatHex(fiat),
      BigInt(fiatShareMinor),
      checkMemo(memo),
    ]),
  paySplitShare: ({ id }) => enc("paySplitShare", [BigInt(id)]),
  closeSplitBill: ({ id }) => enc("closeSplitBill", [BigInt(id)]),
  approve: ({ spender, amount }) => encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, BigInt(amount)] }),
};

/** Agentic Wallet CLI preview. `--value` is wei. baw always targets BSC mainnet (56). */
export function bawPreview({ to, value, data }, from) {
  return [
    "baw contract-call preview",
    "--binanceChainId 56",
    `--from ${from || "<YOUR_AGENT_WALLET>"}`,
    `--to ${to}`,
    `--value ${BigInt(value).toString()}`,
    `--inputData ${data}`,
    "--json",
  ].join(" ");
}

export const BAW_SETTINGS = "baw wallet settings --json";
export const BAW_EXECUTE = "baw contract-call execute --requestId <REQUEST_ID> --json";

/** Deadline `hours` from now (+2 min margin for the 1-hour minimum). */
export function deadlineFromHours(hours, nowSec = Math.floor(Date.now() / 1000)) {
  const h = Number(hours);
  if (!Number.isFinite(h) || h <= 0) throw new Error("hours must be a positive number");
  return BigInt(nowSec + Math.round(h * 3600) + (h <= 1 ? 120 : 0));
}

/** Fiat minor units → USD with 8 decimals, given fiat units per 1 USD. */
export function fiatMinorToUsdE8(minor, fiatPerUsd) {
  const rateE8 = BigInt(Math.round(fiatPerUsd * 1e8));
  return (BigInt(minor) * 1_000_000n * 100_000_000n) / rateE8;
}

/** USD (8 decimals) → wei. USDT (18 decimals, $1); native uses the native/USD price (8 decimals). */
export function usdE8ToWei(usdE8, token, nativeUsdE8) {
  if (token === "USDT") return BigInt(usdE8) * 10_000_000_000n;
  return (BigInt(usdE8) * 10n ** 18n) / BigInt(nativeUsdE8);
}
