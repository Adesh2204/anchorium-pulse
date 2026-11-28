import { encodeFunctionData, erc20Abi, zeroAddress, type Address, type Hex } from "viem";
import { agentPayHubAbi } from "./abi";
import { COIN_META, type Coin } from "./coins";

/** The hub's sentinel for the chain's native coin. */
export const NATIVE_TOKEN: Address = zeroAddress;

/** A settlement coin (NATIVE, USDT, USDC, BTC, SOL, NEAR, ETH). Kept under its old name for existing imports. */
export type TokenKind = Coin;

/** One transaction to send: an optional token approval first, then the hub call. */
export type TxStep = { label: string; to: Address; data: Hex; value: bigint };

export const ESCROW_STATUS = ["None", "Open", "Released", "Refunded", "Cancelled"] as const;

type PaymentArgs = {
  token: Address;
  amount: bigint;
  fiatCurrency: Hex;
  fiatAmountMinor: bigint;
  memo: string;
};

/** Calldata builders matched 1:1 to the AgentPayHub ABI (viem types: uint16 → number, uint64/uint256 → bigint). */
export const hubCalldata = {
  activateProfile: () => encodeFunctionData({ abi: agentPayHubAbi, functionName: "activateProfile" }),
  deactivateProfile: () => encodeFunctionData({ abi: agentPayHubAbi, functionName: "deactivateProfile" }),

  payInstant: (a: PaymentArgs & { recipient: Address }) =>
    encodeFunctionData({
      abi: agentPayHubAbi,
      functionName: "payInstant",
      args: [a.recipient, a.token, a.amount, a.fiatCurrency, a.fiatAmountMinor, a.memo],
    }),

  createEscrow: (a: PaymentArgs & { payee: Address; deadline: bigint }) =>
    encodeFunctionData({
      abi: agentPayHubAbi,
      functionName: "createEscrow",
      args: [a.payee, a.token, a.amount, a.deadline, a.fiatCurrency, a.fiatAmountMinor, a.memo],
    }),

  releaseEscrow: (id: bigint) => encodeFunctionData({ abi: agentPayHubAbi, functionName: "releaseEscrow", args: [id] }),
  cancelEscrowByPayee: (id: bigint) =>
    encodeFunctionData({ abi: agentPayHubAbi, functionName: "cancelEscrowByPayee", args: [id] }),
  refundExpiredEscrow: (id: bigint) =>
    encodeFunctionData({ abi: agentPayHubAbi, functionName: "refundExpiredEscrow", args: [id] }),

  createSplitBill: (a: {
    recipient: Address;
    token: Address;
    shareAmount: bigint;
    totalShares: number;
    deadline: bigint;
    fiatCurrency: Hex;
    fiatShareMinor: bigint;
    memo: string;
  }) =>
    encodeFunctionData({
      abi: agentPayHubAbi,
      functionName: "createSplitBill",
      args: [a.recipient, a.token, a.shareAmount, a.totalShares, a.deadline, a.fiatCurrency, a.fiatShareMinor, a.memo],
    }),

  paySplitShare: (id: bigint) => encodeFunctionData({ abi: agentPayHubAbi, functionName: "paySplitShare", args: [id] }),
  closeSplitBill: (id: bigint) => encodeFunctionData({ abi: agentPayHubAbi, functionName: "closeSplitBill", args: [id] }),

  approve: (spender: Address, amount: bigint) =>
    encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] }),
};

/** Native payments attach `amount` as msg.value; token payments attach 0 (the hub pulls after approval). */
export function valueFor(token: TokenKind, amount: bigint): bigint {
  return token === "NATIVE" ? amount : 0n;
}

/**
 * Steps for a hub call that may need a token approval first. `tokenAddress` is the coin's ERC-20 (ignored for NATIVE);
 * `allowance` is the sender's current allowance for the hub, or null when unknown (the approval is then included).
 */
export function withApproval(opts: {
  token: TokenKind;
  tokenAddress: Address | null;
  hub: Address;
  amount: bigint;
  allowance: bigint | null;
  call: TxStep;
}): TxStep[] {
  const steps: TxStep[] = [];
  if (opts.token !== "NATIVE" && opts.tokenAddress && (opts.allowance === null || opts.allowance < opts.amount)) {
    steps.push({
      label: `Approve exact ${COIN_META[opts.token].label} amount`,
      to: opts.tokenAddress,
      data: hubCalldata.approve(opts.hub, opts.amount),
      value: 0n,
    });
  }
  steps.push(opts.call);
  return steps;
}

/** Agentic Wallet CLI preview command. `--value` is in wei. Always BSC mainnet (chain 56). */
export function bawPreviewCommand(step: { to: Address; data: Hex; value: bigint }, from?: string | null): string {
  return [
    "baw contract-call preview",
    "--binanceChainId 56",
    `--from ${from || "<YOUR_AGENT_WALLET>"}`,
    `--to ${step.to}`,
    `--value ${step.value.toString()}`,
    `--inputData ${step.data}`,
    "--json",
  ].join(" ");
}

export const BAW_EXECUTE_COMMAND = "baw contract-call execute --requestId <REQUEST_ID> --json";
export const BAW_SETTINGS_COMMAND = "baw wallet settings --json";

/** Local Anvil equivalent (unlocked test accounts, so no key is ever involved). */
export function castSendCommand(step: { to: Address; data: Hex; value: bigint }, from: string, rpcUrl: string) {
  return `cast send ${step.to} ${step.data} --value ${step.value.toString()} --from ${from} --unlocked --rpc-url ${rpcUrl}`;
}

/** Copy-ready CLI block for one or more steps (token flows are two calls: approve, then the hub call). */
export function bawScript(steps: TxStep[], from?: string | null): string {
  if (steps.length === 1) return bawPreviewCommand(steps[0], from);
  return steps
    .map((s, i) => `# Step ${i + 1}/${steps.length}: ${s.label}\n${bawPreviewCommand(s, from)}\n${BAW_EXECUTE_COMMAND}`)
    .join("\n\n");
}
