import type { Coin } from "./coins";
import type { Fiat } from "./fiat";

/**
 * "Connect any crypto website": presets for real crypto-only stores. They are illustrative starting points, not
 * partners: Anchorium Pulse isn't affiliated with these sites, and prices, coins and terms are examples to check on
 * each site. The escrow always pays a verified settlement relay (an opted-in merchant on the hub), which then
 * fulfils the order on the external site.
 */
export type ConnectPreset = {
  id: string;
  name: string;
  url: string;
  category: string;
  coins: Coin[];
  itemName: string;
  /** Example price in minor units per currency (₹85 and €0.85 per US dollar). */
  price: Record<Fiat, number>;
  /** Default verified relay (merchant handle without ".ai"). */
  relay: string;
};

export const CONNECT_BADGE = "Crypto Checkout · No Local Bank Rails";

/** Merchants that act as Demo Settlement Relays for connected websites, in default order. */
export const RELAY_KEYS = ["cloudnode", "globalpass"] as const;
export const RELAY_LABEL = "Demo Settlement Relay — verified on-chain escrow locks funds here before external fulfillment";

const usd = (dollars: number): Record<Fiat, number> => ({
  USD: Math.round(dollars * 100),
  INR: Math.round(dollars * 85 * 100),
  EUR: Math.round(dollars * 85),
});

export const CONNECT_PRESETS: readonly ConnectPreset[] = [
  {
    id: "bitlaunch",
    name: "BitLaunch",
    url: "https://bitlaunch.io",
    category: "Crypto-Only Cloud VPS (DigitalOcean / Vultr / Linode)",
    coins: ["BTC", "ETH", "SOL", "USDT"],
    itemName: "Hourly Cloud Server Credit",
    price: usd(10),
    relay: "cloudnode",
  },
  {
    id: "privex",
    name: "Privex",
    url: "https://www.privex.io",
    category: "Crypto-Only Privacy Servers & Hosting",
    coins: ["BTC", "ETH", "SOL", "USDT"],
    itemName: "Privacy VPS Starter",
    price: usd(12),
    relay: "cloudnode",
  },
  {
    id: "njalla",
    name: "Njalla",
    url: "https://njal.la",
    category: "Privacy Domains, VPS & VPN",
    coins: ["BTC", "ETH", "USDT"],
    itemName: "Privacy Domain Registration",
    price: usd(15),
    relay: "cloudnode",
  },
  {
    id: "bitvps",
    name: "BitVPS",
    url: "https://bitvps.com",
    category: "No-KYC Linux/Windows VPS ($11/mo)",
    coins: ["BTC", "ETH", "SOL"],
    itemName: "BVX02 Helsinki Linux VPS",
    price: usd(11),
    relay: "cloudnode",
  },
  {
    id: "bitrefill",
    name: "Bitrefill",
    url: "https://www.bitrefill.com",
    category: "Global Gift Cards & Travel eSIMs (186+ Countries)",
    coins: ["BTC", "ETH", "SOL", "USDT", "USDC"],
    itemName: "Global eSIM / Gift Card",
    price: usd(15),
    relay: "globalpass",
  },
  {
    id: "cryptorefills",
    name: "CryptoRefills",
    url: "https://www.cryptorefills.com",
    category: "6,600+ Global Gift Cards, eSIMs & Flights",
    coins: ["BTC", "ETH", "USDT", "USDC"],
    itemName: "International Flight / eSIM Voucher",
    price: usd(20),
    relay: "globalpass",
  },
];

export const SITE_URL_MAX = 200;
export const SITE_NAME_MAX = 40;
export const SITE_ITEM_MAX = 60;

/**
 * Accepts only plain https URLs with a real hostname (no credentials, no IP literals, no localhost) and returns them
 * normalised (origin + path, no query or fragment), or an error.
 */
export function normaliseSiteUrl(raw: unknown): { url: string; host: string } | { error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { error: "Enter the website's https:// address." };
  const text = raw.trim();
  if (text.length > SITE_URL_MAX) return { error: `Website addresses are limited to ${SITE_URL_MAX} characters.` };
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { error: "That doesn't look like a website address." };
  }
  if (u.protocol !== "https:") return { error: "Only https:// websites can be connected." };
  if (u.username || u.password) return { error: "Website addresses can't contain a user name or password." };
  const host = u.hostname.toLowerCase();
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) {
    return { error: "Use the website's public domain name (for example https://bitlaunch.io)." };
  }
  const path = u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "");
  return { url: `https://${host}${u.port ? `:${u.port}` : ""}${path}`, host };
}

/** "www.bitrefill.com" → "bitrefill.com" (display only). */
export function displayHost(host: string): string {
  return host.replace(/^www\./, "");
}

export function findPreset(id: string | null | undefined): ConnectPreset | null {
  return CONNECT_PRESETS.find((p) => p.id === id) ?? null;
}
