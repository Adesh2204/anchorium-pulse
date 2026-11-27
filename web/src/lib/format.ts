import { formatUnits, type Address } from "viem";

export const NATIVE_LABEL = "Native";

export function shortAddress(address: string | null | undefined): string {
  if (!address) return "";
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function shortHash(hash: string | null | undefined): string {
  if (!hash) return "";
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

export function sameAddress(a: Address | string | null | undefined, b: Address | string | null | undefined) {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

/** Human token amount with sensible precision (18 decimals for both tokens). */
export function formatTokenAmount(wei: bigint): string {
  const n = Number(formatUnits(wei, 18));
  if (n === 0) return "0";
  if (n >= 1) return new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(n);
  return new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4 }).format(n);
}

export function tokenLabel(isNative: boolean): string {
  return isNative ? NATIVE_LABEL : "USDT";
}

/** "2h 14m left", "3d 4h left", "expired 5m ago". */
export function timeLeft(deadlineSec: number, nowSec: number): string {
  const diff = deadlineSec - nowSec;
  const abs = Math.abs(diff);
  const d = Math.floor(abs / 86400);
  const h = Math.floor((abs % 86400) / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = Math.floor(abs % 60);
  const span = d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
  return diff >= 0 ? `${span} left` : `expired ${span} ago`;
}

export function formatDateTime(sec: number): string {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(sec * 1000));
}

/** Pinned to UTC, for every place that labels the time "UTC" (receipts render on servers in any time zone). */
export function formatDateTimeUtc(sec: number): string {
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(sec * 1000));
}

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}
