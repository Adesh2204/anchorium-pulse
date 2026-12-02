import { formatUnits, getAddress, isAddress, zeroAddress, type Address } from "viem";

// Build-time flag, declared here so the minifier drops the local/staging-only coins (and their names) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

/** Every coin the code knows about (local and staging test chains). */
export type Coin = "USDT" | "NATIVE" | "USDC" | "BTC" | "SOL" | "NEAR" | "ETH";

/**
 * Settlement coins, in picker order. Every one settles through AgentPayHub as-is: NATIVE is the chain's gas coin
 * (`address(0)`), the rest are 18-decimal ERC-20s the hub owner allowlisted with the existing `setTokenAllowed`.
 * A mainnet build ships BNB and USDT only (the two coins the hub's constructor allowlists).
 * Shared by the server (quotes, orders) and the client (pickers, labels).
 */
export const COINS: readonly Coin[] = IS_MAINNET_BUILD ? ["NATIVE", "USDT"] : ["USDT", "NATIVE", "USDC", "BTC", "SOL", "NEAR", "ETH"];

/** Token address per coin on the configured chain (NATIVE is always the zero address). */
export type CoinAddresses = Partial<Record<Coin, Address>>;

export type CoinMeta = {
  /** Used in amounts: "0.000142 BTC", "0.0167 Native". */
  label: string;
  /** Picker label. */
  short: string;
  name: string;
  /** Maximum fraction digits shown (on-chain amounts stay exact). */
  decimals: number;
  /** Stablecoins settle at $1, like the hub's own USD accounting for USDT. */
  stable: boolean;
  /** One-character glyph for the coin badge. */
  glyph: string;
};

const USDT_META: CoinMeta = { label: "USDT", short: "USDT", name: "Tether USD (BEP-20)", decimals: 2, stable: true, glyph: "₮" };

export const COIN_META: Record<Coin, CoinMeta> = IS_MAINNET_BUILD
  ? ({
      USDT: USDT_META,
      NATIVE: { label: "BNB", short: "BNB", name: "BNB · the network's own coin", decimals: 4, stable: false, glyph: "⚡" },
    } as Record<Coin, CoinMeta>)
  : {
      USDT: USDT_META,
      NATIVE: { label: "Native", short: "Native", name: "1-Click Native · Native Gas Token", decimals: 4, stable: false, glyph: "⚡" },
      USDC: { label: "USDC", short: "USDC", name: "USD Coin", decimals: 2, stable: true, glyph: "$" },
      BTC: { label: "BTC", short: "BTC", name: "Wrapped BTC", decimals: 6, stable: false, glyph: "₿" },
      SOL: { label: "SOL", short: "SOL", name: "Wrapped SOL", decimals: 4, stable: false, glyph: "◎" },
      NEAR: { label: "NEAR", short: "NEAR", name: "Wrapped NEAR", decimals: 2, stable: false, glyph: "Ⓝ" },
      ETH: { label: "ETH", short: "ETH", name: "Wrapped ETH", decimals: 4, stable: false, glyph: "Ξ" },
    };

export const NATIVE_ADDRESS: Address = zeroAddress;

export function isCoin(value: unknown): value is Coin {
  return typeof value === "string" && (COINS as readonly string[]).includes(value);
}

/** "btc", "BTC" → "BTC"; anything outside the list → null. */
export function parseCoin(raw: unknown): Coin | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toUpperCase();
  return isCoin(v) ? v : null;
}

/** The coin a token address belongs to on this chain, or null for an unknown token. */
export function coinForAddress(tokens: CoinAddresses, address: string | null | undefined): Coin | null {
  if (!address) return null;
  const a = address.toLowerCase();
  if (a === NATIVE_ADDRESS) return "NATIVE";
  for (const coin of COINS) {
    const t = tokens[coin];
    if (t && t.toLowerCase() === a) return coin;
  }
  return null;
}

/** Token address for a coin, or null when the coin isn't deployed on this chain. */
export function coinAddress(tokens: CoinAddresses, coin: Coin): Address | null {
  if (coin === "NATIVE") return NATIVE_ADDRESS;
  const t = tokens[coin];
  return t && isAddress(t) ? getAddress(t) : null;
}

/** Display amount with the coin's precision, keeping at least two significant digits for tiny amounts. */
export function formatCoinAmount(wei: bigint, coin: Coin | null): string {
  const n = Number(formatUnits(wei, 18));
  if (n === 0) return "0";
  const decimals = coin ? COIN_META[coin].decimals : 4;
  if (n >= 10 ** -decimals * 10) {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: decimals }).format(n);
  }
  return new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 }).format(n);
}

/** "0.000142 BTC" (unknown tokens are labelled "tokens"). */
export function coinAmountText(wei: bigint, coin: Coin | null): string {
  return `${formatCoinAmount(wei, coin)} ${coin ? COIN_META[coin].label : "tokens"}`;
}

export function coinLabel(coin: Coin | null): string {
  return coin ? COIN_META[coin].label : "Token";
}
