import type { Coin } from "./coins";
import type { Fiat } from "./fiat";

/** Guest Checkout marketplace catalogue. Shared by the server (pricing) and the client (storefront). */
export type CatalogIcon = "sparkles" | "key" | "ticket" | "server" | "globe" | "shield" | "sim" | "gift" | "cpu";

export type CatalogItem = {
  id: string;
  /** Merchant handle (without ".ai") that sells this item. */
  merchant: string;
  name: string;
  tagline: string;
  /** Settlement value in USD with 8 decimals. Stablecoin orders lock exactly this; other coins lock its live equivalent. */
  usdE8: bigint;
  /** Merchant list price per currency in minor units. It is the receipt label stored on-chain, never a fiat payment. */
  price: Record<Fiat, bigint>;
  /** What unlocks for the buyer once the escrow is released on-chain. */
  deliverable: string;
  icon: CatalogIcon;
  /** Coins the merchant suggests for this item (every allowlisted coin still works). */
  recommended: Coin[];
};

/** Display details of the demo merchants (each one must also hold an Agent ID and opt in on-chain to sell). */
export const MERCHANT_PROFILES: Record<string, { title: string; blurb: string }> = {
  cloudnode: { title: "Crypto-only cloud, VPS and privacy", blurb: "Servers, domains and VPNs paid straight from escrow." },
  globalpass: { title: "Global eSIMs, gift cards and compute", blurb: "Travel data, digital gift cards and GPU time." },
  chai: { title: "Indie AI tools and developer packs", blurb: "Prompt packs, API credits and test passes." },
};

/** Prices follow ₹85 and €0.85 per US dollar, so every currency shows the same value. */
export const CATALOG: readonly CatalogItem[] = [
  {
    id: "linux-vps",
    merchant: "cloudnode",
    name: "Anonymous Linux VPS (1 Month, Helsinki)",
    tagline: "2 vCPU · 4 GB RAM · 80 GB NVMe in a Helsinki data centre.",
    usdE8: 11_00000000n,
    price: { INR: 93_500n, USD: 1_100n, EUR: 935n },
    deliverable: "VPS activation code",
    icon: "server",
    recommended: ["BTC", "SOL", "USDT"],
  },
  {
    id: "privacy-domain",
    merchant: "cloudnode",
    name: "Privacy .dev / .ai Domain (1 Year)",
    tagline: "One year of registration with WHOIS privacy on by default.",
    usdE8: 15_00000000n,
    price: { INR: 127_500n, USD: 1_500n, EUR: 1_275n },
    deliverable: "Domain registration code",
    icon: "globe",
    recommended: ["ETH", "USDT"],
  },
  {
    id: "wireguard-vpn",
    merchant: "cloudnode",
    name: "No-Log WireGuard VPN (3 Months)",
    tagline: "Three months of WireGuard access on a no-log network.",
    usdE8: 5_00000000n,
    price: { INR: 42_500n, USD: 500n, EUR: 425n },
    deliverable: "WireGuard access key",
    icon: "shield",
    recommended: ["NEAR", "SOL"],
  },
  {
    id: "travel-esim",
    merchant: "globalpass",
    name: "Global Travel eSIM (5 GB · 180+ Countries)",
    tagline: "5 GB of data that works in more than 180 countries.",
    usdE8: 12_00000000n,
    price: { INR: 102_000n, USD: 1_200n, EUR: 1_020n },
    deliverable: "eSIM activation code",
    icon: "sim",
    recommended: ["SOL", "USDC"],
  },
  {
    id: "gift-card",
    merchant: "globalpass",
    name: "Global Gaming / Software Gift Card",
    tagline: "A $20 digital gift card for games and software stores.",
    usdE8: 20_00000000n,
    price: { INR: 170_000n, USD: 2_000n, EUR: 1_700n },
    deliverable: "Gift card redemption code",
    icon: "gift",
    recommended: ["BTC", "USDT"],
  },
  {
    id: "gpu-pass",
    merchant: "globalpass",
    name: "Decentralized GPU Compute Pass (10 hrs)",
    tagline: "Ten hours on a shared decentralized GPU network.",
    usdE8: 10_00000000n,
    price: { INR: 85_000n, USD: 1_000n, EUR: 850n },
    deliverable: "Compute pass code",
    icon: "cpu",
    recommended: ["NEAR", "ETH"],
  },
  {
    id: "prompt-pack",
    merchant: "chai",
    name: "AI Prompt Engineering Pack",
    tagline: "120 field-tested prompts for agents, coding and research.",
    usdE8: 10_00000000n,
    price: { INR: 85_000n, USD: 1_000n, EUR: 850n },
    deliverable: "Prompt pack licence key",
    icon: "sparkles",
    recommended: ["USDT", "NATIVE"],
  },
  {
    id: "api-credits",
    merchant: "chai",
    name: "Pro API Credits (1 Month)",
    tagline: "One month of pro-tier agent API credits.",
    usdE8: 5_00000000n,
    price: { INR: 42_500n, USD: 500n, EUR: 425n },
    deliverable: "API credit voucher",
    icon: "key",
    recommended: ["USDT", "NATIVE"],
  },
  {
    id: "micro-tip",
    merchant: "chai",
    name: "Micro Tip / Test Pass",
    tagline: "The smallest end-to-end run of the whole flow.",
    usdE8: 59_000000n,
    price: { INR: 5_000n, USD: 59n, EUR: 50n },
    deliverable: "Test pass code",
    icon: "ticket",
    recommended: ["USDT", "NATIVE"],
  },
];

/** The merchant slot that sells the original Demo Shop items when a deployment configures its own primary merchant. */
export const DEFAULT_SHOP_MERCHANT = "chai";

export function findItem(id: string | null | undefined): CatalogItem | null {
  return CATALOG.find((item) => item.id === id) ?? null;
}

/** Catalogue key ("chai") of a configured merchant entry ("chai", "chai.ai", or an address). */
export function merchantKey(entry: string): string {
  return entry.trim().toLowerCase().replace(/^@/, "").replace(/\.ai$/, "");
}
