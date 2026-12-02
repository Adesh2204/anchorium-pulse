import { getAddress, isAddress, parseEventLogs, type Address, type Hex } from "viem";
import { agentPayHubAbi } from "./abi";
import { getPublicClient, readPublicProfile } from "./chain.server";
import type { AppConfig } from "./config-types";
import { formatFiatMinor, hexToFiat, isFiat, parseFiatMinor, type Fiat } from "./fiat";
import { coinAmountText, coinForAddress, formatCoinAmount, type Coin } from "./coins";
import { sameAddress, shortAddress } from "./format";
import { findOrderByEscrow } from "./orderStore";
import { ORDER_MEMO_PREFIX } from "./orders-shared";
import { SHAREABLE_MODES, type ReceiptMode } from "./receipt-shared";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

export { MODE_HEADLINE, MODE_LABEL, receiptQuery, type ReceiptMode } from "./receipt-shared";

export type ReceiptData = {
  verified: boolean;
  mode: ReceiptMode;
  fiat: Fiat | null;
  fiatMinor: bigint | null;
  /** Settlement coin of the transaction (null when unverified or not one of the listed coins). */
  coin: Coin | null;
  amountWei: bigint | null;
  from: Address | null;
  to: Address | null;
  fromLabel: string | null;
  toLabel: string | null;
  memo: string;
  txHash: Hex | null;
  timestamp: number | null;
  chainLabel: string;
  detail: string | null;
};

/** Code points covered by the bundled Inter subset: Basic Latin, Latin-1, Latin Ext-A, punctuation, currency. */
const RECEIPT_FONT_RANGES: [number, number][] = [
  [0x20, 0x7e],
  [0xa0, 0x17f],
  [0x2000, 0x206f],
  [0x20a0, 0x20c0],
];

function fontCovers(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return RECEIPT_FONT_RANGES.some(([lo, hi]) => c >= lo && c <= hi);
}

/** Keeps only characters the bundled receipt font covers, so rendering never needs a network font fetch. */
export function receiptSafeText(text: string, max = 64): string {
  const cleaned = Array.from(text).filter(fontCovers).join("").replace(/\s+/g, " ").trim();
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

async function labelFor(cfg: AppConfig, address: Address | null): Promise<string | null> {
  if (!address) return null;
  try {
    // Handles are shown only for opted-in profiles; everyone else is a short address.
    const p = await readPublicProfile(cfg, address);
    if (p.active && p.handle) return `${p.handle}.ai`;
  } catch {
    /* fall through */
  }
  return shortAddress(address);
}

function modeParam(raw: string | null): ReceiptMode {
  return SHAREABLE_MODES.find((m) => m === raw) ?? "instant";
}

/** Memo of escrow `id` (from its EscrowCreated event, else a Guest Checkout order that bound it). */
async function escrowMemo(cfg: AppConfig, hub: Address, id: bigint, toBlock: bigint): Promise<string> {
  const client = getPublicClient(cfg);
  const fromDeploy = /^\d+$/.test(cfg.deployBlock) ? BigInt(cfg.deployBlock) : 0n;
  for (const fromBlock of [fromDeploy, toBlock > 49_999n ? toBlock - 49_999n : 0n]) {
    try {
      const [log] = await client.getContractEvents({ address: hub, abi: agentPayHubAbi, eventName: "EscrowCreated", args: { id }, fromBlock, toBlock });
      if (log) return log.args.memo ?? "";
    } catch {
      /* range-limited RPC: retry with the recent window */
    }
  }
  try {
    const o = await findOrderByEscrow(cfg.chainId, hub, id.toString());
    if (o) return `${ORDER_MEMO_PREFIX}${o.id}`;
  } catch {
    /* no order store */
  }
  return "";
}

/** Reads the hub event(s) of `tx` and returns verified receipt data, or an unverified preview from the params. */
export async function loadReceipt(cfg: AppConfig, q: URLSearchParams): Promise<ReceiptData> {
  const chainLabel = !IS_MAINNET_BUILD && cfg.mode === "local" ? "Local Anvil" : cfg.chainName;
  const txRaw = q.get("tx");
  const txHash = txRaw && /^0x[0-9a-fA-F]{64}$/.test(txRaw) ? (txRaw as Hex) : null;

  if (txHash && cfg.hub) {
    try {
      const verified = await verifyTx(cfg, cfg.hub, txHash);
      if (verified) {
        return {
          ...verified,
          fromLabel: await labelFor(cfg, verified.from),
          toLabel: await labelFor(cfg, verified.to),
          txHash,
          chainLabel,
        };
      }
    } catch {
      /* unverified preview below */
    }
  }

  const fiatRaw = (q.get("fiat") ?? "").toUpperCase();
  const fiat = isFiat(fiatRaw) ? fiatRaw : null;
  const fromRaw = q.get("from");
  const toRaw = q.get("to");
  const from = fromRaw && isAddress(fromRaw) ? getAddress(fromRaw) : null;
  const to = toRaw && isAddress(toRaw) ? getAddress(toRaw) : null;
  return {
    verified: false,
    mode: modeParam(q.get("mode")),
    fiat,
    fiatMinor: fiat ? parseFiatMinor(q.get("amount") ?? "") : null,
    coin: null,
    amountWei: null,
    from,
    to,
    fromLabel: from ? shortAddress(from) : null,
    toLabel: to ? shortAddress(to) : null,
    memo: receiptSafeText(q.get("memo") ?? ""),
    txHash,
    timestamp: null,
    chainLabel,
    detail: null,
  };
}

type Verified = Omit<ReceiptData, "fromLabel" | "toLabel" | "txHash" | "chainLabel">;

async function verifyTx(cfg: AppConfig, hub: Address, hash: Hex): Promise<Verified | null> {
  const client = getPublicClient(cfg);
  const receipt = await client.getTransactionReceipt({ hash });
  if (receipt.status !== "success") return null;
  const logs = parseEventLogs({ abi: agentPayHubAbi, logs: receipt.logs.filter((l) => sameAddress(l.address, hub)) });
  if (!logs.length) return null;
  const block = await client.getBlock({ blockNumber: receipt.blockNumber });
  const timestamp = Number(block.timestamp);
  const base = { verified: true, timestamp };

  const payment = logs.find((l) => l.eventName === "PaymentSent");
  if (payment && payment.eventName === "PaymentSent") {
    const a = payment.args;
    return {
      ...base,
      mode: "instant",
      fiat: hexToFiat(a.fiatCurrency),
      fiatMinor: a.fiatAmountMinor,
      coin: coinForAddress(cfg.tokens, a.token),
      amountWei: a.amount,
      from: a.payer,
      to: a.recipient,
      memo: receiptSafeText(a.memo),
      detail: null,
    };
  }

  const share = logs.find((l) => l.eventName === "SplitSharePaid");
  if (share && share.eventName === "SplitSharePaid") {
    const s = await client.readContract({ address: hub, abi: agentPayHubAbi, functionName: "getSplit", args: [share.args.id] });
    return {
      ...base,
      mode: "split",
      fiat: hexToFiat(s.fiatCurrency),
      fiatMinor: s.fiatShareMinor,
      coin: coinForAddress(cfg.tokens, s.token),
      amountWei: s.shareAmount,
      from: share.args.payer,
      to: s.recipient,
      memo: "",
      detail: `Split #${share.args.id} · ${share.args.sharesPaid}/${s.totalShares} shares paid`,
    };
  }

  const released = logs.find((l) => l.eventName === "EscrowReleased");
  if (released && released.eventName === "EscrowReleased") {
    const id = released.args.id;
    const [e, memo] = await Promise.all([
      client.readContract({ address: hub, abi: agentPayHubAbi, functionName: "getEscrow", args: [id] }),
      escrowMemo(cfg, hub, id, receipt.blockNumber),
    ]);
    const orderId = memo.startsWith(ORDER_MEMO_PREFIX) ? memo.slice(ORDER_MEMO_PREFIX.length) : null;
    return {
      ...base,
      mode: orderId ? "checkout" : "release",
      fiat: hexToFiat(e.fiatCurrency),
      fiatMinor: e.fiatAmountMinor,
      coin: coinForAddress(cfg.tokens, e.token),
      amountWei: e.amount,
      from: e.payer,
      to: released.args.payee,
      memo: receiptSafeText(orderId ? `Order ${orderId} · sponsored by a verified peer` : memo),
      detail: `Escrow #${id} · payee trust score ${released.args.newTrustScore}`,
    };
  }

  const created = logs.find((l) => l.eventName === "EscrowCreated");
  if (created && created.eventName === "EscrowCreated") {
    const a = created.args;
    return {
      ...base,
      mode: "escrow",
      fiat: hexToFiat(a.fiatCurrency),
      fiatMinor: a.fiatAmountMinor,
      coin: coinForAddress(cfg.tokens, a.token),
      amountWei: a.amount,
      from: a.payer,
      to: a.payee,
      memo: receiptSafeText(a.memo),
      detail: `Escrow #${a.id}`,
    };
  }

  const split = logs.find((l) => l.eventName === "SplitCreated");
  if (split && split.eventName === "SplitCreated") {
    const a = split.args;
    return {
      ...base,
      mode: "split-created",
      fiat: hexToFiat(a.fiatCurrency),
      fiatMinor: a.fiatShareMinor * BigInt(a.totalShares),
      coin: coinForAddress(cfg.tokens, a.token),
      amountWei: a.shareAmount * BigInt(a.totalShares),
      from: a.creator,
      to: a.recipient,
      memo: receiptSafeText(a.memo),
      detail: `Split #${a.id} · ${a.totalShares} × ${hexToFiat(a.fiatCurrency) ? formatFiatMinor(a.fiatShareMinor, hexToFiat(a.fiatCurrency)!) : formatCoinAmount(a.shareAmount, coinForAddress(cfg.tokens, a.token))}`,
    };
  }

  const closed = logs.find((l) => l.eventName === "EscrowRefunded" || l.eventName === "EscrowCancelled");
  if (closed && (closed.eventName === "EscrowRefunded" || closed.eventName === "EscrowCancelled")) {
    const e = await client.readContract({ address: hub, abi: agentPayHubAbi, functionName: "getEscrow", args: [closed.args.id] });
    return {
      ...base,
      mode: closed.eventName === "EscrowRefunded" ? "refund" : "cancel",
      fiat: hexToFiat(e.fiatCurrency),
      fiatMinor: e.fiatAmountMinor,
      coin: coinForAddress(cfg.tokens, e.token),
      amountWei: e.amount,
      from: e.payee,
      to: e.payer,
      memo: "",
      detail: `Escrow #${closed.args.id}`,
    };
  }
  return null;
}

/** "₹50" (or the token amount when no fiat label is known). */
export function receiptAmountText(r: ReceiptData): string {
  if (r.fiat && r.fiatMinor !== null) return formatFiatMinor(r.fiatMinor, r.fiat);
  if (r.amountWei !== null) return coinAmountText(r.amountWei, r.coin);
  return "Payment";
}

/** Token line for verified receipts, e.g. "0.000951 Native" or "0.000142 BTC". */
export function receiptTokenText(r: ReceiptData): string | null {
  if (r.amountWei === null || !r.verified) return null;
  return coinAmountText(r.amountWei, r.coin);
}
