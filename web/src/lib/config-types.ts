import type { Address } from "viem";
import type { CoinAddresses } from "./coins";

/** local = Anvil 31337, testnet = BSC testnet 97 (practice mode, no real money), mainnet = BSC 56. */
export type ChainMode = "local" | "testnet" | "mainnet";

/** A pre-funded Anvil account with a mock Agent ID (local mode only). */
export type TestAccount = { index: number; address: Address; handle: string };

/** Public, serialisable app configuration resolved on the server at request time. */
export type AppConfig = {
  mode: ChainMode;
  chainId: number;
  chainName: string;
  rpcUrl: string;
  /** Primary RPC first, then public fallbacks (viem `fallback` transport). */
  rpcUrls: string[];
  hub: Address | null;
  agentId: Address | null;
  usdt: Address | null;
  /** Decimal string; lower bound for event (memo) lookups. */
  deployBlock: string;
  testAccounts: TestAccount[];
  siteUrl: string | null;
  explorerTxBase: string | null;
  /** Explorer base for addresses, e.g. https://bscscan.com/address/ (null on Anvil). */
  explorerAddressBase: string | null;
  /** Native coin symbol for amounts (gas, payments): BNB, tBNB, or ETH on Anvil. */
  nativeSymbol: string;
  /** Where the other mode lives: practice (testnet) build ↔ live (mainnet) build. Null when not deployed. */
  practiceUrl: string | null;
  liveUrl: string | null;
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
