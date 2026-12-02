// Mainnet build stand-in for src/lib/catalog.ts: no sample shop items or merchants on mainnet.
import type { CatalogItem } from "../lib/catalog";

export type { CatalogIcon, CatalogItem } from "../lib/catalog";
export const MERCHANT_PROFILES: Record<string, { title: string; blurb: string }> = {};
export const CATALOG: readonly CatalogItem[] = [];
export const DEFAULT_SHOP_MERCHANT = "";
export function findItem(_id: string | null | undefined): CatalogItem | null {
  return null;
}
export function merchantKey(entry: string): string {
  return entry.trim().toLowerCase().replace(/^@/, "").replace(/\.ai$/, "");
}
