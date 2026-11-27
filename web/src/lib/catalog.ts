import type { Fiat } from "./fiat";

/** Demo Shop catalogue for Guest Checkout. Shared by the server (pricing) and the client (storefront). */
export type CatalogItem = {
  id: string;
  name: string;
  tagline: string;
  /** Settlement value in USD with 8 decimals. USDT orders lock exactly this; Native orders lock its live equivalent. */
  usdE8: bigint;
  /** Merchant list price per currency in minor units. It is the receipt label stored on-chain, never a fiat payment. */
  price: Record<Fiat, bigint>;
  /** What unlocks for the buyer once the escrow is released on-chain. */
  deliverable: string;
  icon: "sparkles" | "key" | "ticket";
};

export const CATALOG: readonly CatalogItem[] = [
  {
    id: "prompt-pack",
    name: "AI Prompt Engineering Pack",
    tagline: "120 field-tested prompts for agents, coding and research.",
    usdE8: 10_00000000n,
    price: { INR: 85_000n, USD: 1_000n, EUR: 850n },
    deliverable: "Prompt pack licence key",
    icon: "sparkles",
  },
  {
    id: "api-credits",
    name: "Pro API Credits (1 Month)",
    tagline: "One month of pro-tier agent API credits.",
    usdE8: 5_00000000n,
    price: { INR: 42_500n, USD: 500n, EUR: 425n },
    deliverable: "API credit voucher",
    icon: "key",
  },
  {
    id: "micro-tip",
    name: "Micro Tip / Test Pass",
    tagline: "The smallest end-to-end run of the whole flow.",
    usdE8: 59_000000n,
    price: { INR: 5_000n, USD: 59n, EUR: 50n },
    deliverable: "Test pass code",
    icon: "ticket",
  },
];

export function findItem(id: string | null | undefined): CatalogItem | null {
  return CATALOG.find((item) => item.id === id) ?? null;
}
