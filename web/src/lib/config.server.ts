import { readFileSync } from "node:fs";
import path from "node:path";
import { getAddress, isAddress, type Address } from "viem";
import { COINS, type CoinAddresses } from "./coins";
import type { AppConfig, TestAccount } from "./config-types";

/** Official BSC mainnet contracts (verified on-chain, see contracts/docs/DESIGN_NOTES.md). */
export const MAINNET_AGENT_ID: Address = "0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F";
export const MAINNET_USDT: Address = "0x55d398326f99059fF775485246999027B3197955";
/**
 * BSC-pegged 18-decimal tokens (symbol and decimals checked on-chain). Only NATIVE and USDT are allowlisted by the hub's
 * constructor; the rest settle once the hub owner calls setTokenAllowed(token, true). Until then they quote fine and
 * the UI marks them "Quote Ready (Enable on Hub)".
 */
export const MAINNET_TOKENS: CoinAddresses = {
  NATIVE: "0x0000000000000000000000000000000000000000",
  USDT: MAINNET_USDT,
  USDC: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
  BTC: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c",
  SOL: "0x570A5D26f7765Ecb712C0924E4De545B89fD43dF",
  NEAR: "0x1Fa4a73a3F0133f0025378af00236f3aBDEE5D63",
  ETH: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8",
};
/**
 * Public BSC RPCs, best first for eth_getLogs (the indexer's heaviest call). A configured NEXT_PUBLIC_RPC_URL goes in
 * front; the rest stay as fallbacks so one dead endpoint never takes the app down.
 */
export const MAINNET_PUBLIC_RPCS = ["https://bsc-rpc.publicnode.com", "https://bsc.drpc.org", "https://bsc-dataseed.bnbchain.org"];
export const TESTNET_PUBLIC_RPCS = [
  "https://bsc-testnet-rpc.publicnode.com",
  "https://bsc-testnet.drpc.org",
  "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
];
const DEFAULT_MAINNET_RPC = MAINNET_PUBLIC_RPCS[0];
/** Public mainnet RPC used for read-only reference data (the gas price behind the network-fee estimate) in local mode. */
export const MAINNET_REFERENCE_RPC = DEFAULT_MAINNET_RPC;
const DEFAULT_LOCAL_RPC = "http://127.0.0.1:8545";

/** Runtime env read. Dynamic key access keeps Next.js from inlining build-time values. */
function env(name: string): string | undefined {
  const value = process.env[name];
  return value !== undefined && value.trim() !== "" ? value.trim() : undefined;
}

/** Primary (env) first, then the public list, without duplicates. */
function rpcList(primary: string | undefined, publics: string[]): string[] {
  return [...new Set([primary, ...publics].filter((u): u is string => !!u))];
}

function cleanUrl(value: string | undefined): string | null {
  return value && /^https?:\/\//.test(value) ? value.replace(/\/+$/, "") : null;
}

function toAddress(value: unknown): Address | null {
  return typeof value === "string" && isAddress(value) ? getAddress(value) : null;
}

/** "0xabc…:chai,0xdef…:priya" → TestAccount[] */
function parseTestAccounts(raw: string | undefined): TestAccount[] {
  if (!raw) return [];
  const accounts: TestAccount[] = [];
  raw.split(",").forEach((entry, index) => {
    const [address, handle = ""] = entry.split(":");
    const parsed = toAddress(address?.trim());
    if (parsed) accounts.push({ index, address: parsed, handle: handle.trim() });
  });
  return accounts;
}

type LocalDeployments = {
  AgentPayHub?: string;
  agentId?: string;
  usdt?: string;
  tokens?: Record<string, string>;
  demoMerchants?: string[];
  deployBlock?: number | string;
  rpcUrl?: string;
  testAccounts?: { index?: number; address?: string; handle?: string }[];
  demoMerchant?: string;
  demoSponsor?: string;
};

/** "chai.ai", "@chai" or an address → "chai" / checksummed address; anything else → null. */
function normaliseMerchant(value: string | undefined): string | null {
  const v = value?.trim().replace(/^@/, "") ?? "";
  if (!v) return null;
  if (isAddress(v)) return getAddress(v);
  const handle = v.replace(/\.ai$/i, "");
  return /^[a-z0-9-]{1,63}$/i.test(handle) ? handle.toLowerCase() : null;
}

/** Coin → address map from a deployments file (unknown keys and bad addresses dropped; USDT falls back to `usdt`). */
function tokensFrom(raw: Record<string, string> | undefined, usdt: Address | null): CoinAddresses {
  const out: CoinAddresses = { NATIVE: "0x0000000000000000000000000000000000000000" };
  for (const coin of COINS) {
    const a = toAddress(raw?.[coin]);
    if (a) out[coin] = a;
  }
  if (!out.USDT && usdt) out.USDT = usdt;
  return out;
}

/** Unique merchant handles/addresses, demo merchant first. */
function merchantList(first: string | null, rest: (string | undefined)[]): string[] {
  const out: string[] = [];
  for (const m of [first, ...rest.map((r) => normaliseMerchant(r))]) {
    if (m && !out.some((x) => x.toLowerCase() === m.toLowerCase())) out.push(m);
  }
  return out;
}

function readLocalDeployments(): LocalDeployments | null {
  const file =
    env("LOCAL_DEPLOYMENTS_FILE") ?? path.join(process.cwd(), "..", "contracts", "deployments", "31337.json");
  try {
    // Dev-only fallback outside the app folder; keep it out of output file tracing.
    return JSON.parse(readFileSync(/*turbopackIgnore: true*/ file, "utf8")) as LocalDeployments;
  } catch {
    return null;
  }
}

/**
 * Resolves the app configuration for this request.
 * - `NEXT_PUBLIC_CHAIN_MODE=mainnet` → BSC mainnet (56) with the official Agent ID + USDT and NEXT_PUBLIC_HUB_ADDRESS.
 * - otherwise local Anvil (31337): ../contracts/deployments/31337.json (written by local-dev.sh) is the source of
 *   truth, so a fresh `local-dev.sh` run always wins over stale env values; NEXT_PUBLIC_* only fill in when the
 *   file is missing.
 * NEXT_PUBLIC_DEMO_MERCHANT (handle or address) picks the Guest Checkout merchant in either mode;
 * NEXT_PUBLIC_DEMO_MERCHANTS (comma-separated) adds more merchants next to deployments/31337.json's demoMerchants.
 */
export function getAppConfig(): AppConfig {
  const rawMode = env("NEXT_PUBLIC_CHAIN_MODE");
  const mode = rawMode === "mainnet" || rawMode === "testnet" ? rawMode : "local";
  const siteUrl = env("NEXT_PUBLIC_SITE_URL")?.replace(/\/+$/, "") ?? null;
  const merchantOverride = normaliseMerchant(env("NEXT_PUBLIC_DEMO_MERCHANT"));

  const urls = { practiceUrl: cleanUrl(env("NEXT_PUBLIC_PRACTICE_URL")), liveUrl: cleanUrl(env("NEXT_PUBLIC_LIVE_URL")) };

  if (mode === "mainnet") {
    const hub = toAddress(env("NEXT_PUBLIC_HUB_ADDRESS"));
    const rpcUrls = rpcList(env("NEXT_PUBLIC_RPC_URL"), MAINNET_PUBLIC_RPCS);
    return {
      mode,
      chainId: 56,
      chainName: "BNB Smart Chain",
      rpcUrl: rpcUrls[0],
      rpcUrls,
      hub,
      agentId: toAddress(env("NEXT_PUBLIC_AGENT_ID_ADDRESS")) ?? MAINNET_AGENT_ID,
      usdt: toAddress(env("NEXT_PUBLIC_USDT_ADDRESS")) ?? MAINNET_USDT,
      tokens: { ...MAINNET_TOKENS, USDT: toAddress(env("NEXT_PUBLIC_USDT_ADDRESS")) ?? MAINNET_USDT },
      deployBlock: env("NEXT_PUBLIC_DEPLOY_BLOCK") ?? "0",
      testAccounts: [],
      siteUrl,
      explorerTxBase: "https://bscscan.com/tx/",
      explorerAddressBase: "https://bscscan.com/address/",
      nativeSymbol: "BNB",
      ...urls,
      configSource: hub ? "env" : "missing",
      demoMerchant: merchantOverride,
      merchants: merchantList(merchantOverride, (env("NEXT_PUBLIC_DEMO_MERCHANTS") ?? "").split(",")),
      demoSponsor: null,
    };
  }

  if (mode === "testnet") {
    // Practice mode: same code against BSC testnet. Agent ID and USDT are the mocks deployed by Deploy.s.sol (97).
    const hub = toAddress(env("NEXT_PUBLIC_HUB_ADDRESS"));
    const usdt = toAddress(env("NEXT_PUBLIC_USDT_ADDRESS"));
    const agentId = toAddress(env("NEXT_PUBLIC_AGENT_ID_ADDRESS"));
    const rpcUrls = rpcList(env("NEXT_PUBLIC_RPC_URL"), TESTNET_PUBLIC_RPCS);
    return {
      mode,
      chainId: 97,
      chainName: "BNB Smart Chain Testnet",
      rpcUrl: rpcUrls[0],
      rpcUrls,
      hub,
      agentId,
      usdt,
      tokens: tokensFrom(undefined, usdt),
      deployBlock: env("NEXT_PUBLIC_DEPLOY_BLOCK") ?? "0",
      testAccounts: [],
      siteUrl,
      explorerTxBase: "https://testnet.bscscan.com/tx/",
      explorerAddressBase: "https://testnet.bscscan.com/address/",
      nativeSymbol: "tBNB",
      ...urls,
      configSource: hub && agentId && usdt ? "env" : "missing",
      demoMerchant: merchantOverride,
      merchants: merchantList(merchantOverride, (env("NEXT_PUBLIC_DEMO_MERCHANTS") ?? "").split(",")),
      demoSponsor: null,
    };
  }

  const file = readLocalDeployments();
  const fileHub = toAddress(file?.AgentPayHub);
  const envHub = toAddress(env("NEXT_PUBLIC_HUB_ADDRESS"));
  if (!fileHub && envHub) {
    return {
      mode,
      chainId: 31337,
      chainName: "Anvil Local",
      rpcUrl: env("NEXT_PUBLIC_RPC_URL") ?? DEFAULT_LOCAL_RPC,
      rpcUrls: [env("NEXT_PUBLIC_RPC_URL") ?? DEFAULT_LOCAL_RPC],
      hub: envHub,
      agentId: toAddress(env("NEXT_PUBLIC_AGENT_ID_ADDRESS")),
      usdt: toAddress(env("NEXT_PUBLIC_USDT_ADDRESS")),
      tokens: tokensFrom(undefined, toAddress(env("NEXT_PUBLIC_USDT_ADDRESS"))),
      deployBlock: env("NEXT_PUBLIC_DEPLOY_BLOCK") ?? "0",
      testAccounts: parseTestAccounts(env("NEXT_PUBLIC_TEST_ACCOUNTS")),
      siteUrl,
      explorerTxBase: null,
      explorerAddressBase: null,
      nativeSymbol: "ETH",
      ...urls,
      configSource: "env",
      demoMerchant: merchantOverride,
      merchants: merchantList(merchantOverride, (env("NEXT_PUBLIC_DEMO_MERCHANTS") ?? "").split(",")),
      demoSponsor: null,
    };
  }

  const testAccounts: TestAccount[] = [];
  (file?.testAccounts ?? []).forEach((t, i) => {
    const address = toAddress(t.address);
    if (address) testAccounts.push({ index: t.index ?? i, address, handle: t.handle ?? "" });
  });
  const hub = fileHub;
  const usdt = toAddress(file?.usdt);
  const demoMerchant = merchantOverride ?? normaliseMerchant(file?.demoMerchant);
  const localRpc = file?.rpcUrl ?? env("NEXT_PUBLIC_RPC_URL") ?? DEFAULT_LOCAL_RPC;
  return {
    mode,
    chainId: 31337,
    chainName: "Anvil Local",
    rpcUrl: localRpc,
    rpcUrls: [localRpc],
    hub,
    agentId: toAddress(file?.agentId),
    usdt,
    // Older deployments files (before the multi-coin upgrade) have only `usdt`: those chains settle NATIVE + USDT.
    tokens: tokensFrom(file?.tokens, usdt),
    deployBlock: file?.deployBlock !== undefined ? String(file.deployBlock) : "0",
    testAccounts,
    siteUrl,
    explorerTxBase: null,
    explorerAddressBase: null,
    nativeSymbol: "ETH",
    ...urls,
    configSource: hub ? "deployments-file" : "missing",
    demoMerchant,
    merchants: merchantList(demoMerchant, [...(file?.demoMerchants ?? []), ...(env("NEXT_PUBLIC_DEMO_MERCHANTS") ?? "").split(",")]),
    demoSponsor: normaliseMerchant(file?.demoSponsor),
  };
}
