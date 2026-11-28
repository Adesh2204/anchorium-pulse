import { hexToString, stringToHex, type Hex } from "viem";

export const FIATS = ["INR", "USD", "EUR"] as const;
export type Fiat = (typeof FIATS)[number];

export const FIAT_META: Record<Fiat, { symbol: string; locale: string; presets: number[] }> = {
  INR: { symbol: "₹", locale: "en-IN", presets: [50, 100, 500, 1000] },
  USD: { symbol: "$", locale: "en-US", presets: [1, 5, 10, 25] },
  EUR: { symbol: "€", locale: "en-IE", presets: [1, 5, 10, 25] },
};

export function isFiat(value: unknown): value is Fiat {
  return typeof value === "string" && (FIATS as readonly string[]).includes(value);
}

/** "INR" → 0x494e52 (bytes3, as the contract stores it). */
export function fiatToHex(fiat: Fiat): Hex {
  return stringToHex(fiat, { size: 3 });
}

/** 0x494e52 → "INR" (null for anything outside the allowlist). */
export function hexToFiat(hex: Hex): Fiat | null {
  try {
    const code = hexToString(hex, { size: 3 }).replace(/\0/g, "");
    return isFiat(code) ? code : null;
  } catch {
    return null;
  }
}

/** Parses a decimal fiat string ("50", "50.5", "50.25") into minor units (paise / cents). No floats involved. */
export function parseFiatMinor(input: string): bigint | null {
  const value = input.trim().replace(/,/g, "");
  const match = /^(\d{1,12})(?:\.(\d{0,2}))?$/.exec(value);
  if (!match) return null;
  const minor = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0") || "0");
  return minor > 0n ? minor : null;
}

/** 5000n + INR → "₹50"; 5025n → "₹50.25". */
export function formatFiatMinor(minor: bigint | number, fiat: Fiat): string {
  const m = typeof minor === "bigint" ? minor : BigInt(Math.round(minor));
  const whole = m % 100n === 0n;
  return new Intl.NumberFormat(FIAT_META[fiat].locale, {
    style: "currency",
    currency: fiat,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(Number(m) / 100);
}

export function formatUsd(usd: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: usd > 0 && usd < 0.01 ? 4 : 2,
  }).format(usd);
}

const E8 = 100_000_000n;

/** Fiat minor units → USD with 8 decimals, given "fiat units per 1 USD". */
export function fiatMinorToUsdE8(minor: bigint, fiatPerUsd: number): bigint {
  const rateE8 = BigInt(Math.round(fiatPerUsd * 1e8));
  if (rateE8 <= 0n) return 0n;
  return (minor * 1_000_000n * E8) / rateE8;
}

/**
 * USD (8 decimals) → wei of an 18-decimal coin priced at `priceUsdE8` (USD per whole coin, 8 decimals). A $1
 * stablecoin gives exactly usdE8 × 1e10, the same conversion the hub uses for USDT.
 */
export function usdE8ToWei(usdE8: bigint, priceUsdE8: bigint): bigint {
  if (priceUsdE8 <= 0n) return 0n;
  return (usdE8 * 10n ** 18n) / priceUsdE8;
}

export function usdE8ToNumber(usdE8: bigint): number {
  return Number(usdE8) / 1e8;
}

/** 5025n → "50.25", 5000n → "50" (major units as a plain decimal string, e.g. for URLs). */
export function minorToDecimalString(minor: bigint): string {
  const whole = minor / 100n;
  const frac = minor % 100n;
  return frac === 0n ? whole.toString() : `${whole}.${frac.toString().padStart(2, "0")}`;
}

/** Keeps a typed amount to digits plus one dot with at most 2 decimals. */
export function sanitizeAmountInput(raw: string): string {
  const cleaned = raw.replace(/,/g, "").replace(/[^\d.]/g, "");
  const [whole, ...rest] = cleaned.split(".");
  const intPart = whole.replace(/^0+(?=\d)/, "").slice(0, 12);
  return rest.length ? `${intPart || "0"}.${rest.join("").slice(0, 2)}` : intPart;
}
