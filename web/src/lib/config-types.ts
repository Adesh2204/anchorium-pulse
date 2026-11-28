import type { Address } from "viem";
import type { CoinAddresses } from "./coins";

export type ChainMode = "local" | "mainnet";

/** A pre-funded Anvil account with a mock Agent ID (local mode only). */
export type TestAccount = { index: number; address: Address; handle: string };

/** Public, serialisable app configuration resolved on the server at request time. */
export type AppConfig = {
  mode: ChainMode;
  chainId: number;
  chainName: string;
  rpcUrl: string;
  hub: Address | null;
  agentId: Address | null;
  usdt: Address | null;
  /** Decimal string; lower bound for event (memo) lookups. */
  deployBlock: string;
  testAccounts: TestAccount[];
  siteUrl: string | null;
  explorerTxBase: string | null;
  configSource: "env" | "deployments-file" | "missing";
  /** Settlement coins deployed on this chain (NATIVE is always the zero address). */
  tokens: CoinAddresses;
  /** Guest Checkout demo merchant: an Agent ID handle without ".ai" (or an address). Must be opted in to sell. */
  demoMerchant: string | null;
  /** Every Guest Checkout merchant (handles without ".ai", or addresses), first one = demoMerchant. Each must be opted in. */
  merchants: string[];
  /** Local demo only: the Anvil test handle that plays the Peer Sponsor in the role switcher. */
  demoSponsor: string | null;
};
