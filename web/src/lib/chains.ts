import { defineChain, type Chain } from "viem";
import { bsc, bscTestnet } from "viem/chains";
import type { AppConfig } from "./config-types";

/** viem chain for the configured mode. Mainnet keeps viem's BSC definition (incl. multicall3). */
export function chainFromConfig(cfg: Pick<AppConfig, "mode" | "rpcUrl"> & { rpcUrls?: string[] }): Chain {
  const http = cfg.rpcUrls?.length ? cfg.rpcUrls : [cfg.rpcUrl];
  if (cfg.mode === "mainnet") {
    return { ...bsc, rpcUrls: { default: { http } } };
  }
  if (cfg.mode === "testnet") {
    return { ...bscTestnet, rpcUrls: { default: { http } } };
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
