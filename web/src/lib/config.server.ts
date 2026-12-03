import { getAddress, isAddress, type Address } from "viem";
import type { CoinAddresses } from "./coins";
import type { AppConfig } from "./config-types";

/** Official BSC mainnet contracts (verified on-chain, see contracts/docs/DESIGN_NOTES.md). */
export const MAINNET_AGENT_ID: Address = "0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F";
export const MAINNET_USDT: Address = "0x55d398326f99059fF775485246999027B3197955";
/**
 * Mainnet settles BNB and USDT only: the two coins the hub's constructor allowlists (decision 2026-12-01).
 * Adding a coin later = verify its address, have the owner call setTokenAllowed(token, true), then list it here.
 */
export const MAINNET_TOKENS: CoinAddresses = {
  NATIVE: "0x0000000000000000000000000000000000000000",
  USDT: MAINNET_USDT,
};
/**
 * Public BSC RPCs, best first for eth_getLogs (the indexer's heaviest call). A configured NEXT_PUBLIC_RPC_URL goes in
 * front; the rest stay as fallbacks so one dead endpoint never takes the app down.
 */
export const MAINNET_PUBLIC_RPCS = ["https://bsc-rpc.publicnode.com", "https://bsc.drpc.org", "https://bsc-dataseed.bnbchain.org"];
/** Public mainnet RPC used for read-only reference data (gas price, Chainlink price) even on a local fork. */
export const MAINNET_REFERENCE_RPC = MAINNET_PUBLIC_RPCS[0];

/** Runtime env read. Dynamic key access keeps Next.js from inlining build-time values. */
function env(name: string): string | undefined {
  const value = process.env[name];
  return value !== undefined && value.trim() !== "" ? value.trim() : undefined;
}

function toAddress(value: unknown): Address | null {
  return typeof value === "string" && isAddress(value) ? getAddress(value) : null;
}

/** A local mainnet fork (anvil --fork-url, chain id stays 56): never fall back to the real chain. */
function isLocalRpc(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const h = new URL(url).hostname;
    return h === "127.0.0.1" || h === "localhost";
  } catch {
    return false;
  }
}

/**
 * The app configuration: BNB Smart Chain mainnet (56) with the official Agent ID + USDT and NEXT_PUBLIC_HUB_ADDRESS.
 *
 * - Pages read it at BUILD time (the static export bakes it into the HTML), the API Worker at request time. Both get
 *   the same values from web/wrangler.jsonc `vars` (scripts/cf-deploy.mjs builds with them).
 * - Without NEXT_PUBLIC_HUB_ADDRESS hub buttons say the contract is needed and Instant Pay pays wallets directly.
 * - Pointing NEXT_PUBLIC_RPC_URL at 127.0.0.1 runs the same app against a local mainnet fork (docs/LAUNCH_DAY.md).
 */
export function getAppConfig(): AppConfig {
  const hub = toAddress(env("NEXT_PUBLIC_HUB_ADDRESS"));
  const primary = env("NEXT_PUBLIC_RPC_URL");
  const rpcUrls = isLocalRpc(primary) ? [primary as string] : [...new Set([primary, ...MAINNET_PUBLIC_RPCS].filter((u): u is string => !!u))];
  const usdt = toAddress(env("NEXT_PUBLIC_USDT_ADDRESS")) ?? MAINNET_USDT;
  return {
    mode: "mainnet",
    chainId: 56,
    chainName: "BNB Smart Chain",
    rpcUrl: rpcUrls[0],
    rpcUrls,
    hub,
    agentId: toAddress(env("NEXT_PUBLIC_AGENT_ID_ADDRESS")) ?? MAINNET_AGENT_ID,
    usdt,
    tokens: { ...MAINNET_TOKENS, USDT: usdt },
    deployBlock: env("NEXT_PUBLIC_DEPLOY_BLOCK") ?? "0",
    testAccounts: [],
    siteUrl: env("NEXT_PUBLIC_SITE_URL")?.replace(/\/+$/, "") ?? null,
    explorerTxBase: "https://bscscan.com/tx/",
    explorerAddressBase: "https://bscscan.com/address/",
    nativeSymbol: "BNB",
    configSource: hub ? "env" : "missing",
    demoMerchant: null,
    merchants: [],
    demoSponsor: null,
  };
}
