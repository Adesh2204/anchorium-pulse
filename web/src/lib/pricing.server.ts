import { parseEther } from "viem";
import { agentPayHubAbi } from "./abi";
import { getPublicClient } from "./chain.server";
import type { AppConfig } from "./config-types";
import type { Fiat } from "./fiat";
import { NATIVE_TOKEN } from "./hub-calls";

/** Rates are cached in memory for 60 seconds. */
export const RATE_CACHE_SECONDS = 60;
const TTL_MS = RATE_CACHE_SECONDS * 1000;

/** Fallbacks used only when every live source fails (clearly flagged in responses). */
const FALLBACK_FX: Record<Fiat, number> = { USD: 1, INR: 88.5, EUR: 0.86 };
const FALLBACK_NATIVE_USD_E8 = 600n * 100_000_000n;

export type FxRates = { perUsd: Record<Fiat, number>; source: string; fetchedAt: number; fallback: boolean };
export type NativePrice = { usdE8: bigint; source: string; fetchedAt: number; fallback: boolean };

let fxCache: FxRates | null = null;
const priceCache = new Map<string, NativePrice>();

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(3_500), cache: "no-store", headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

function validRate(x: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x) && x > 0;
}

/** Fiat units per 1 USD for INR / EUR (USD = 1), from open.er-api.com, then Frankfurter (ECB), then fallback. */
export async function getFxRates(): Promise<FxRates> {
  if (fxCache && Date.now() - fxCache.fetchedAt < TTL_MS) return fxCache;
  const sources: { name: string; load: () => Promise<{ INR: unknown; EUR: unknown }> }[] = [
    {
      name: "open.er-api.com",
      load: async () => {
        const j = (await getJson("https://open.er-api.com/v6/latest/USD")) as { result?: string; rates?: Record<string, unknown> };
        if (j.result !== "success" || !j.rates) throw new Error("bad payload");
        return { INR: j.rates.INR, EUR: j.rates.EUR };
      },
    },
    {
      name: "frankfurter (ECB)",
      load: async () => {
        const j = (await getJson("https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR,EUR")) as { rates?: Record<string, unknown> };
        if (!j.rates) throw new Error("bad payload");
        return { INR: j.rates.INR, EUR: j.rates.EUR };
      },
    },
  ];
  for (const s of sources) {
    try {
      const r = await s.load();
      if (validRate(r.INR) && validRate(r.EUR)) {
        fxCache = { perUsd: { USD: 1, INR: r.INR, EUR: r.EUR }, source: s.name, fetchedAt: Date.now(), fallback: false };
        return fxCache;
      }
    } catch {
      /* try next source */
    }
  }
  // Cache the fallback briefly too, so a dead network doesn't add latency to every request.
  fxCache = { perUsd: { ...FALLBACK_FX }, source: "fallback (offline)", fetchedAt: Date.now(), fallback: true };
  return fxCache;
}

/**
 * Native coin price in USD (8 decimals). Prefers the hub's own oracle read (`quoteUsdValueE8`, the same price the
 * contract records on receipts), then CoinGecko, then a fixed fallback.
 */
export async function getNativeUsdE8(cfg: AppConfig): Promise<NativePrice> {
  const key = `${cfg.chainId}:${cfg.hub}`;
  const cached = priceCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < TTL_MS) return cached;

  let result: NativePrice | null = null;
  if (cfg.hub) {
    try {
      const usdE8 = await getPublicClient(cfg).readContract({
        address: cfg.hub,
        abi: agentPayHubAbi,
        functionName: "quoteUsdValueE8",
        args: [NATIVE_TOKEN, parseEther("1")],
      });
      if (usdE8 > 0n) {
        result = {
          usdE8,
          source: cfg.mode === "local" ? "hub oracle (local mock feed)" : "hub oracle (Chainlink)",
          fetchedAt: Date.now(),
          fallback: false,
        };
      }
    } catch {
      /* fall through */
    }
  }
  if (!result) {
    try {
      // CoinGecko's API id for the BSC native coin.
      const j = (await getJson("https://api.coingecko.com/api/v3/simple/price?ids=binancecoin&vs_currencies=usd")) as Record<
        string,
        { usd?: unknown }
      >;
      const usd = j?.binancecoin?.usd;
      if (validRate(usd)) {
        result = { usdE8: BigInt(Math.round(usd * 1e8)), source: "coingecko", fetchedAt: Date.now(), fallback: false };
      }
    } catch {
      /* fall through */
    }
  }
  result ??= { usdE8: FALLBACK_NATIVE_USD_E8, source: "fallback (offline)", fetchedAt: Date.now(), fallback: true };
  priceCache.set(key, result);
  return result;
}
