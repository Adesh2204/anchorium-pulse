import { formatFiatMinor, type Fiat } from "./fiat";

/**
 * Guest Checkout charges, shown before every order. Anchorium Pulse itself charges nothing: the protocol fee is ₹0
 * and the hub has no fee logic at all. The only extra is a small convenience fee the buyer pays straight to the peer
 * sponsor together with the item price (off-chain, never through this app), and the sponsor covers the chain's
 * network fee for the on-chain escrow.
 */
export const SPONSOR_FEE_THRESHOLD_INR_MINOR = 50_000n; // ₹500
export const SPONSOR_FEE_SMALL_INR_MINOR = 500; // ₹5 below ₹500
export const SPONSOR_FEE_LARGE_INR_MINOR = 1_000; // ₹10 from ₹500

export const TAX_NOTE =
  "Informational estimate only — Anchorium Pulse does not withhold or avoid taxes. In India, 1% VDA TDS applies to the sponsor only if annual VDA thresholds (₹50,000 / ₹10,000) are exceeded; both parties remain responsible for local tax reporting.";

/** ₹5 for orders under ₹500, ₹10 from ₹500 (in paise), from the order's INR-equivalent price. */
export function sponsorFeeInrMinor(inrEquivalentMinor: bigint): number {
  return inrEquivalentMinor >= SPONSOR_FEE_THRESHOLD_INR_MINOR ? SPONSOR_FEE_LARGE_INR_MINOR : SPONSOR_FEE_SMALL_INR_MINOR;
}

/** Converts an INR amount (paise) into `fiat` minor units at the given "units per USD" rates (at least 1 minor unit). */
export function inrMinorTo(fiat: Fiat, inrMinor: number, perUsd: Record<Fiat, number>): number {
  if (fiat === "INR") return inrMinor;
  const inrPerUsd = perUsd.INR;
  const fiatPerUsd = perUsd[fiat];
  if (!(inrPerUsd > 0) || !(fiatPerUsd > 0)) return 0;
  return Math.max(1, Math.round((inrMinor * fiatPerUsd) / inrPerUsd));
}

/** INR equivalent (paise) of an amount in `fiat` minor units. */
export function toInrMinor(fiat: Fiat, minor: bigint, perUsd: Record<Fiat, number>): bigint {
  if (fiat === "INR") return minor;
  const inrPerUsd = perUsd.INR;
  const fiatPerUsd = perUsd[fiat];
  if (!(inrPerUsd > 0) || !(fiatPerUsd > 0)) return 0n;
  return BigInt(Math.round((Number(minor) * inrPerUsd) / fiatPerUsd));
}

/** "~₹1" for the chain network fee estimate (sub-rupee amounts read "< ₹1"). */
export function formatNetworkFeeInr(inr: number | null | undefined): string | null {
  if (inr === null || inr === undefined || !Number.isFinite(inr)) return null;
  if (inr < 0.5) return "< ₹1";
  return `~₹${Math.round(inr).toLocaleString("en-IN")}`;
}

/** The full breakdown a buyer sees before confirming, and that the order keeps. */
export type FeeBreakdown = {
  fiat: Fiat;
  itemFiatMinor: number;
  itemFormatted: string;
  sponsorFeeFiatMinor: number;
  sponsorFeeFormatted: string;
  totalBuyerPayableFiatMinor: number;
  totalBuyerPayableFormatted: string;
  protocolFeeFormatted: string;
  platformTaxFormatted: string;
  estimatedNetworkFeeInr: number | null;
  networkFeeFormatted: string | null;
  taxNote: string;
};

export function buildFeeBreakdown(p: {
  fiat: Fiat;
  itemFiatMinor: bigint;
  sponsorFeeFiatMinor: number;
  estimatedNetworkFeeInr: number | null;
  taxNote?: string;
}): FeeBreakdown {
  const item = Number(p.itemFiatMinor);
  const total = item + p.sponsorFeeFiatMinor;
  return {
    fiat: p.fiat,
    itemFiatMinor: item,
    itemFormatted: formatFiatMinor(p.itemFiatMinor, p.fiat),
    sponsorFeeFiatMinor: p.sponsorFeeFiatMinor,
    sponsorFeeFormatted: formatFiatMinor(p.sponsorFeeFiatMinor, p.fiat),
    totalBuyerPayableFiatMinor: total,
    totalBuyerPayableFormatted: formatFiatMinor(total, p.fiat),
    protocolFeeFormatted: formatFiatMinor(0, p.fiat),
    platformTaxFormatted: formatFiatMinor(0, p.fiat),
    estimatedNetworkFeeInr: p.estimatedNetworkFeeInr,
    networkFeeFormatted: formatNetworkFeeInr(p.estimatedNetworkFeeInr),
    taxNote: p.taxNote ?? TAX_NOTE,
  };
}
