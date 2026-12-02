import type { Address } from "viem";
import { isTokenAllowed } from "./chain.server";
import { COINS, COIN_META, coinAddress, type Coin } from "./coins";
import type { AppConfig } from "./config-types";
import { usdE8ToNumber } from "./fiat";
import { getCoinPrices, type CoinPrice } from "./pricing.server";

/** One settlement coin as /api/coins reports it. */
export type CheckoutCoin = {
  coin: Coin;
  label: string;
  name: string;
  address: Address | null;
  /** hub.allowedToken: false = not enabled on the hub, null = unknown (chain unreadable or hub not set). */
  allowed: boolean | null;
  usdPrice: number | null;
  priceSource: string | null;
  /** True when the price is a last-resort fallback. */
  fallback: boolean;
};

/** Stablecoins settle at $1 by definition; every other coin needs a live (non-fallback) price before an order locks it. */
export const priceUsable = (p: CoinPrice) => p.usdE8 > 0n && !p.fallback;

/** hub.allowedToken for every coin this chain has an address for (null where unknown). */
export async function coinAllowlist(cfg: AppConfig): Promise<Record<Coin, boolean | null>> {
  const entries = await Promise.all(
    COINS.map(async (coin) => {
      const address = coinAddress(cfg.tokens, coin);
      return [coin, address ? await isTokenAllowed(cfg, address) : null] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<Coin, boolean | null>;
}

/** Each settlement coin with its address on this chain, hub allowlist status and live USD price. */
export async function getCoinStatus(
  cfg: AppConfig,
  known?: { prices?: Record<Coin, CoinPrice> | null; allow?: Record<Coin, boolean | null> | null },
): Promise<CheckoutCoin[]> {
  const [prices, allow] = await Promise.all([
    known?.prices !== undefined ? known.prices : getCoinPrices(cfg).catch(() => null),
    known?.allow !== undefined ? known.allow : coinAllowlist(cfg).catch(() => null),
  ]);
  return COINS.map((coin) => {
    const price = prices?.[coin];
    return {
      coin,
      label: COIN_META[coin].label,
      name: COIN_META[coin].name,
      address: coinAddress(cfg.tokens, coin),
      allowed: allow?.[coin] ?? null,
      // A fallback price is never shown as a number on mainnet.
      usdPrice: price && !(cfg.mode === "mainnet" && price.fallback) ? usdE8ToNumber(price.usdE8) : null,
      priceSource: price?.source ?? null,
      fallback: price ? !priceUsable(price) : true,
    };
  });
}
