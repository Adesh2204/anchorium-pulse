import type { Address, Hex } from "viem";
import type { CatalogIcon } from "./catalog";
import type { Coin } from "./coins";
import type { FeeBreakdown } from "./fees";
import type { Fiat } from "./fiat";

/** Guest Checkout order lifecycle. Every transition after OPEN is checked against AgentPayHub on-chain. */
export const ORDER_STATUSES = ["OPEN", "ESCROW_LOCKED", "PAYMENT_REPORTED", "COMPLETED", "REFUNDED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_ID_RE = /^AP-\d{4,6}$/;
export const ORDER_MEMO_PREFIX = "ORDER:";
export const PAYOUT_NOTE_MAX = 120;
export const BUYER_NAME_MAX = 32;
export const BUYER_REF_MAX = 40;
/** Default escrow window a sponsor locks for (the contract allows 1 hour to 90 days). */
export const SPONSOR_ESCROW_SECONDS = 2 * 3600;
/** OPEN orders nobody sponsored within this window drop off the Sponsor Desk. */
export const OPEN_ORDER_TTL_MS = 24 * 3600 * 1000;

/** The on-chain memo that ties an escrow to exactly one order (well under the 64-byte limit). */
export function orderMemo(orderId: string): string {
  return `${ORDER_MEMO_PREFIX}${orderId}`;
}

export function isTerminal(status: OrderStatus): boolean {
  return status === "COMPLETED" || status === "REFUNDED" || status === "CANCELLED";
}

export function isLocked(status: OrderStatus): boolean {
  return status === "ESCROW_LOCKED" || status === "PAYMENT_REPORTED";
}

export const STATUS_META: Record<OrderStatus, { label: string; tone: "neutral" | "pulse" | "amber" | "rose" | "sky" }> = {
  OPEN: { label: "Waiting for a sponsor", tone: "sky" },
  ESCROW_LOCKED: { label: "Escrow locked on-chain", tone: "pulse" },
  PAYMENT_REPORTED: { label: "Payment reported", tone: "amber" },
  COMPLETED: { label: "Settled on-chain", tone: "pulse" },
  REFUNDED: { label: "Refunded to sponsor", tone: "rose" },
  CANCELLED: { label: "Cancelled by merchant", tone: "rose" },
};

/**
 * Text the sponsor signs (free, no gas) when binding an escrow to an order. It proves the payout note comes from
 * the wallet that locked the escrow, so nobody watching the chain can swap in their own payment details.
 * Client and server must build exactly the same string.
 */
export function bindMessage(p: { orderId: string; escrowId: string; sponsor: string; payoutNote: string }): string {
  return [
    "Anchorium Pulse: bind sponsored escrow",
    `Order: ${p.orderId}`,
    `Escrow: #${p.escrowId}`,
    `Sponsor: ${p.sponsor.toLowerCase()}`,
    `Payout note: ${p.payoutNote || "(none)"}`,
    "Your Agent ID handle and this note are shown only to this order's buyer.",
    "Signing is free and moves no funds.",
  ].join("\n");
}

/** How long a Sponsor Desk access signature stays valid. */
export const SPONSOR_ACCESS_DAYS = 7;

/**
 * Text a sponsor signs once per browser (free, no gas) to read the private parts of the orders they sponsor:
 * buyer names, payment references and their own payout notes. Everything else on an order is public anyway.
 */
export function sponsorAccessMessage(address: string, expiresIso: string): string {
  return [
    "Anchorium Pulse: Sponsor Desk access",
    `Wallet: ${address.toLowerCase()}`,
    `Valid until: ${expiresIso}`,
    "Lets this browser read the private details of orders this wallet sponsors.",
    "Signing is free and moves no funds.",
  ].join("\n");
}

/** Strips control characters, collapses whitespace and caps the length (in characters). */
export function cleanText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(cleaned).slice(0, max).join("");
}

/** JSON-safe view of an order. Private fields are present only for the matching buyer or sponsor key. */
export type OrderView = {
  id: string;
  status: OrderStatus;
  createdAt: number;
  updatedAt: number;
  chainId: number;
  memo: string;
  item: { id: string; name: string; deliverable: string };
  buyerName: string | null;
  fiat: Fiat;
  fiatCurrencyHex: Hex;
  fiatAmountMinor: string;
  fiatAmountFormatted: string;
  token: Coin;
  /** Display label of the settlement coin ("BTC", "Native"). */
  coinSymbol: string;
  tokenAddress: Address;
  tokenAmountWei: string;
  tokenAmountFormatted: string;
  usdValueE8: string;
  usdValueFormatted: string;
  merchant: { address: Address; handle: string };
  /** What the buyer pays the sponsor off-chain (item + sponsor convenience fee). Null on orders made before fees. */
  fees: OrderFees | null;
  /** Set when the buyer connected an external crypto website; the merchant above is its verified settlement relay. */
  site: { url: string; name: string; host: string } | null;
  escrow: null | {
    id: string;
    txHash: Hex;
    deadline: number;
    amountWei: string;
    lockedAt: number;
  };
  /** The sponsor's handle is public only when their profile is opted in; buyer and sponsor always see it. */
  sponsor: null | { address: Address; handle: string | null; profileActive: boolean; fulfillments: number | null };
  paymentReported: boolean;
  paymentReportedAt: number | null;
  completedAt: number | null;
  release: null | { txHash: Hex | null; trustIncremented: boolean | null; merchantTrustScore: number | null };
  closedAt: number | null;
  closeTxHash: Hex | null;
  /** OPEN past OPEN_ORDER_TTL_MS. */
  expired: boolean;
  /** False when the chain could not be read for this response (state shown as last verified). */
  chainChecked: boolean;
  access: "public" | "buyer" | "sponsor";
  payoutNote?: string | null;
  buyerRef?: string | null;
  unlockCode?: string | null;
};

/** GET /api/orders?scope=desk */
export type DeskResponse = {
  ok: true;
  open: OrderView[];
  mine: OrderView[];
  merchant: OrderView[];
  sponsor: { address: Address; authorized: boolean; fulfillments: number | null } | null;
};

/** Fee lines stored on an order (all in the order's fiat minor units, except the network fee in INR). */
export type OrderFees = Omit<FeeBreakdown, "fiat" | "itemFiatMinor" | "itemFormatted">;

export type CheckoutCatalogItem = {
  id: string;
  name: string;
  tagline: string;
  deliverable: string;
  icon: CatalogIcon;
  /** Catalogue key and display handle of the merchant selling it. */
  merchantKey: string;
  merchantHandle: string;
  recommended: Coin[];
  price: Record<Fiat, { minor: string; formatted: string }>;
  usdValueFormatted: string;
  /** Exact amount per coin at the live price (missing when the coin can't be priced or isn't deployed). */
  tokenAmounts: Partial<Record<Coin, { wei: string; formatted: string }>>;
};

/** An opted-in merchant selling in Guest Checkout (never a holder who hasn't opted in). */
export type CheckoutMerchant = {
  key: string;
  address: Address;
  handle: string;
  /** Soulbound Trust Score read live from the hub. */
  trustScore: number;
  title: string;
  blurb: string;
};

/** A settlement coin as this chain sees it. */
export type CheckoutCoin = {
  coin: Coin;
  label: string;
  name: string;
  address: Address | null;
  /** hub.allowedToken: false = "Quote Ready (Enable on Hub)", null = unknown (chain unreadable or not deployed). */
  allowed: boolean | null;
  usdPrice: number | null;
  priceSource: string | null;
  /** True when the price is a last-resort fallback (orders in this coin are refused until a live price is back). */
  fallback: boolean;
};

export type CheckoutInfo = {
  ok: boolean;
  /** First available merchant (the original single-merchant Demo Shop field). */
  merchant: CheckoutMerchant | null;
  merchants: CheckoutMerchant[];
  /** Why the shop can't sell right now (not configured, merchant not opted in, chain down). */
  unavailable: string | null;
  nativeUsd: number | null;
  priceSource: string | null;
  coins: CheckoutCoin[];
  items: CheckoutCatalogItem[];
};

/** POST /api/orders/preview: the exact numbers an order will be created with, shown before the buyer confirms. */
export type OrderPreview = {
  kind: "catalog" | "site";
  item: { id: string; name: string; deliverable: string };
  merchant: { address: Address; handle: string; trustScore: number };
  site: { url: string; name: string; host: string } | null;
  fiat: Fiat;
  token: Coin;
  coinSymbol: string;
  tokenAddress: Address;
  tokenAmountWei: string;
  tokenAmountFormatted: string;
  usdValueFormatted: string;
  coinUsd: number;
  priceSource: string;
  breakdown: FeeBreakdown;
  networkFeeSource: string;
};
