import { parseEther } from "viem";
import { agentPayHubAbi } from "./abi";
import { getPublicClient } from "./chain.server";
import { COINS, COIN_META, type Coin } from "./coins";
import { MAINNET_PUBLIC_RPCS, MAINNET_REFERENCE_RPC } from "./config.server";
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

/** Chainlink BNB / USD on BSC mainnet: the feed AgentPayHub is deployed with (contracts/script/Deploy.s.sol MAINNET_FEED). */
const MAINNET_BNB_USD_FEED = "0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE" as const;
const FEED_MAX_AGE_SEC = 3_600;
const aggregatorAbi = [
  {
    type: "function",
    name: "latestRoundData",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "roundId", type: "uint80" },
      { name: "answer", type: "int256" },
      { name: "startedAt", type: "uint256" },
      { name: "updatedAt", type: "uint256" },
      { name: "answeredInRound", type: "uint80" },
    ],
  },
] as const;

/**
 * Native coin price in USD (8 decimals). Prefers the hub's own oracle read (`quoteUsdValueE8`, the same price the
 * contract records on receipts); on mainnet before the hub exists, the same Chainlink feed read directly; then
 * CoinGecko; then a fixed fallback (flagged, and never quoted on mainnet).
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
          source: (!IS_MAINNET_BUILD && cfg.mode === "local") ? "hub oracle (local mock feed)" : "hub oracle (Chainlink)",
          fetchedAt: Date.now(),
          fallback: false,
        };
      }
    } catch {
      /* fall through */
    }
  }
  if (!result && cfg.mode === "mainnet") {
    try {
      const [, answer, , updatedAt] = await getPublicClient(cfg).readContract({ address: MAINNET_BNB_USD_FEED, abi: aggregatorAbi, functionName: "latestRoundData" });
      const age = Math.floor(Date.now() / 1000) - Number(updatedAt);
      // The feed has 8 decimals, the same scale as usdE8. A stale or non-positive answer is not used.
      if (answer > 0n && age >= 0 && age <= FEED_MAX_AGE_SEC) {
        result = { usdE8: answer, source: "Chainlink BNB/USD", fetchedAt: Date.now(), fallback: false };
      }
    } catch {
      /* fall through */
    }
  }
  if (!result) {
    const spot = await getSpotPrices();
    const usd = spot.usd.NATIVE;
    if (validRate(usd)) result = { usdE8: BigInt(Math.round(usd * 1e8)), source: spot.source.NATIVE ?? "coingecko", fetchedAt: spot.fetchedAt, fallback: false };
  }
  result ??= { usdE8: FALLBACK_NATIVE_USD_E8, source: "fallback (offline)", fetchedAt: Date.now(), fallback: true };
  priceCache.set(key, result);
  return result;
}

// ───────────────────────────── multi-coin spot prices ─────────────────────────────

// Build-time flag, declared here so a mainnet build drops the other coins' price sources (it only settles BNB + USDT).
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

/** Price API ids. "binancecoin" is CoinGecko's id for the chain's native gas coin (an API key, never shown in the UI). */
const GECKO_IDS: Partial<Record<Coin, string>> = IS_MAINNET_BUILD
  ? { USDT: "tether", NATIVE: "binancecoin" }
  : { USDT: "tether", NATIVE: "binancecoin", USDC: "usd-coin", BTC: "bitcoin", SOL: "solana", NEAR: "near", ETH: "ethereum" };
/** Second source (Coinbase public exchange rates) for the coins it lists. */
const COINBASE_CODES: Partial<Record<Coin, string>> = IS_MAINNET_BUILD
  ? { USDT: "USDT" }
  : { USDT: "USDT", USDC: "USDC", BTC: "BTC", SOL: "SOL", NEAR: "NEAR", ETH: "ETH" };
/** Last-resort prices for test chains only, flagged as fallback wherever they are used. Mainnet has none. */
const FALLBACK_USD: Partial<Record<Coin, number>> = IS_MAINNET_BUILD ? {} : { USDT: 1, USDC: 1, BTC: 60_000, SOL: 71, NEAR: 3, ETH: 1_650 };

type Spot = { usd: Partial<Record<Coin, number>>; source: Partial<Record<Coin, string>>; fetchedAt: number };
let spotCache: Spot | null = null;
let spotInFlight: Promise<Spot> | null = null;

/** Live USD spot prices for all seven coins: CoinGecko, then Coinbase for anything missing. Cached 60 s. */
export async function getSpotPrices(): Promise<Spot> {
  if (spotCache && Date.now() - spotCache.fetchedAt < TTL_MS) return spotCache;
  spotInFlight ??= (async () => {
    const usd: Spot["usd"] = {};
    const source: Spot["source"] = {};
    try {
      const ids = COINS.map((c) => GECKO_IDS[c]).filter(Boolean).join(",");
      const j = (await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd`)) as Record<string, { usd?: unknown }>;
      for (const c of COINS) {
        const id = GECKO_IDS[c];
        const v = id ? j?.[id]?.usd : undefined;
        if (validRate(v)) {
          usd[c] = v;
          source[c] = "coingecko";
        }
      }
    } catch {
      /* try the next source */
    }
    if (COINS.some((c) => COINBASE_CODES[c] && usd[c] === undefined)) {
      try {
        const j = (await getJson("https://api.coinbase.com/v2/exchange-rates?currency=USD")) as { data?: { rates?: Record<string, unknown> } };
        for (const c of COINS) {
          const code = COINBASE_CODES[c];
          if (!code || usd[c] !== undefined) continue;
          const perUsd = Number(j?.data?.rates?.[code]);
          if (validRate(perUsd)) {
            usd[c] = 1 / perUsd;
            source[c] = "coinbase";
          }
        }
      } catch {
        /* fallbacks below */
      }
    }
    spotCache = { usd, source, fetchedAt: Date.now() };
    return spotCache;
  })().finally(() => {
    spotInFlight = null;
  });
  return spotInFlight;
}

export type CoinPrice = {
  usdE8: bigint;
  source: string;
  fallback: boolean;
  fetchedAt: number;
  /** Live market price for display (stablecoins settle at $1 but can trade slightly off it). */
  spotUsd: number | null;
};

/**
 * USD price per whole coin (8 decimals) for every coin. NATIVE prefers the hub's own oracle (the price the contract
 * records); USDT and USDC settle at $1, matching the hub's USD accounting for USDT; BTC, SOL, NEAR and ETH use live
 * spot prices, with flagged fallbacks when every source is down.
 */
export async function getCoinPrices(cfg: AppConfig): Promise<Record<Coin, CoinPrice>> {
  const [spot, native] = await Promise.all([getSpotPrices(), getNativeUsdE8(cfg)]);
  const out = {} as Record<Coin, CoinPrice>;
  for (const coin of COINS) {
    const live = spot.usd[coin];
    if (coin === "NATIVE") {
      out.NATIVE = { usdE8: native.usdE8, source: native.source, fallback: native.fallback, fetchedAt: native.fetchedAt, spotUsd: validRate(live) ? live : null };
    } else if (COIN_META[coin].stable) {
      out[coin] = { usdE8: 100_000_000n, source: "1:1 USD peg", fallback: false, fetchedAt: spot.fetchedAt, spotUsd: validRate(live) ? live : null };
    } else if (validRate(live)) {
      out[coin] = { usdE8: BigInt(Math.round(live * 1e8)), source: spot.source[coin] ?? "coingecko", fallback: false, fetchedAt: spot.fetchedAt, spotUsd: live };
    } else {
      out[coin] = { usdE8: BigInt(Math.round((FALLBACK_USD[coin] ?? 0) * 1e8)), source: "fallback (offline)", fallback: true, fetchedAt: Date.now(), spotUsd: null };
    }
  }
  return out;
}

// ───────────────────────────── network fee estimate ─────────────────────────────

/**
 * Gas a sponsor spends on one Guest Checkout order, measured on AgentPayHub: token coins = exact approve (46k) +
 * createEscrow (273k) + releaseEscrow (125k); the native coin needs no approval (173k + 125k).
 */
export const ORDER_GAS_UNITS = { token: 445_000n, native: 300_000n } as const;
/** BSC's typical gas price when the live read fails (0.05 gwei). */
const FALLBACK_GAS_PRICE_WEI = 50_000_000n;

let gasCache: { at: number; key: string; wei: bigint; source: string; fallback: boolean } | null = null;

/** Live gas price of the configured chain; local Anvil uses mainnet's live price as the reference (its own gas is free). */
async function referenceGasPrice(cfg: AppConfig): Promise<{ wei: bigint; source: string; fallback: boolean }> {
  const key = cfg.mode === "mainnet" ? `${cfg.chainId}:${cfg.rpcUrl}` : "mainnet-reference";
  if (gasCache && gasCache.key === key && Date.now() - gasCache.at < TTL_MS) return gasCache;
  const client =
    cfg.mode === "mainnet" ? getPublicClient(cfg) : getPublicClient({ ...cfg, mode: "mainnet", chainId: 56, rpcUrl: MAINNET_REFERENCE_RPC, rpcUrls: MAINNET_PUBLIC_RPCS });
  let value: { wei: bigint; source: string; fallback: boolean };
  try {
    const wei = await Promise.race([
      client.getGasPrice(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("gas price timeout")), 3_500)),
    ]);
    value = { wei, source: cfg.mode === "mainnet" ? "live gas price" : "live mainnet gas price (test gas is free here)", fallback: false };
  } catch {
    value = { wei: FALLBACK_GAS_PRICE_WEI, source: "typical 0.05 gwei (live gas price unavailable)", fallback: true };
  }
  gasCache = { at: Date.now(), key, ...value };
  return value;
}

export type NetworkFeeEstimate = { inr: number; gasUnits: string; gasPriceWei: string; source: string; fallback: boolean };

/** What the sponsor's escrow transactions cost in INR (the buyer pays none of it). */
export async function estimateNetworkFee(cfg: AppConfig, coin: Coin, nativeUsdE8: bigint, inrPerUsd: number): Promise<NetworkFeeEstimate> {
  const gas = await referenceGasPrice(cfg);
  const units = coin === "NATIVE" ? ORDER_GAS_UNITS.native : ORDER_GAS_UNITS.token;
  const usd = (Number(units * gas.wei) / 1e18) * (Number(nativeUsdE8) / 1e8);
  return {
    inr: Math.round(usd * inrPerUsd * 100) / 100,
    gasUnits: units.toString(),
    gasPriceWei: gas.wei.toString(),
    source: gas.source,
    fallback: gas.fallback,
  };
}

/**
 * Worst-case gas per user action, from `forge test --gas-report` (max column; a wallet's first action costs the most
 * because it also records UserFirstSeen). Token payments add the exact approve (~46k).
 */
export const ACTION_GAS = {
  activate: 146_000n,
  payNative: 186_000n,
  payToken: 232_000n,
  splitCreate: 196_000n,
  splitShare: 212_000n,
  escrowCreate: 319_000n,
  escrowRelease: 182_000n,
} as const;
export type GasAction = keyof typeof ACTION_GAS;

export type GasCost = { native: number; inr: number; gasPriceGwei: number; source: string; fallback: boolean };

/** Network fee of one action in the native coin and in ₹, at the live gas price (mainnet reference off-mainnet). */
export async function estimateActionGas(cfg: AppConfig, actions: GasAction[]): Promise<Record<GasAction, GasCost> | null> {
  try {
    const [gas, native, fx] = await Promise.all([referenceGasPrice(cfg), getNativeUsdE8(cfg), getFxRates()]);
    const out = {} as Record<GasAction, GasCost>;
    for (const a of actions) {
      const nativeAmt = Number(ACTION_GAS[a] * gas.wei) / 1e18;
      const usd = nativeAmt * (Number(native.usdE8) / 1e8);
      out[a] = {
        native: nativeAmt,
        inr: Math.round(usd * fx.perUsd.INR * 100) / 100,
        gasPriceGwei: Number(gas.wei) / 1e9,
        source: gas.source,
        fallback: gas.fallback || native.fallback || fx.fallback,
      };
    }
    return out;
  } catch {
    return null;
  }
}
