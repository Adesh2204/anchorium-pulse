import { defineChain, type Chain } from "viem";
import { bsc } from "viem/chains";
import type { AppConfig } from "./config-types";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

/** viem chain for the configured mode. Mainnet keeps viem's BSC definition (incl. multicall3). */
export function chainFromConfig(cfg: Pick<AppConfig, "mode" | "rpcUrl"> & { rpcUrls?: string[] }): Chain {
  const http = cfg.rpcUrls?.length ? cfg.rpcUrls : [cfg.rpcUrl];
  if (IS_MAINNET_BUILD || cfg.mode === "mainnet") {
    return { ...bsc, rpcUrls: { default: { http } } };
  }
  // Staging only: the build-time check drops this branch (and its testnet strings) from a mainnet build.
  if (process.env.NEXT_PUBLIC_CHAIN_MODE === "testnet" && cfg.mode === "testnet") {
    return defineChain({
      id: 97,
      name: "BNB Smart Chain Testnet",
      nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
      rpcUrls: { default: { http } },
      blockExplorers: { default: { name: "BscScan", url: "https://testnet.bscscan.com" } },
      testnet: true,
    });
  }
  return defineChain({
    id: 31337,
    name: "Anvil Local",
    // Anvil's native test coin. The UI always calls it "Native".
    nativeCurrency: { name: "Anvil Test Coin", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [cfg.rpcUrl] } },
    testnet: true,
  });
}
