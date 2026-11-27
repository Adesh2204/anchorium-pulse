"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import type { Address, Hex } from "viem";
import { useSignMessage } from "wagmi";
import { useApp } from "@/components/app-context";
import { useNow } from "./hooks";
import {
  SPONSOR_ACCESS_DAYS,
  isTerminal,
  sponsorAccessMessage,
  type CheckoutInfo,
  type DeskResponse,
  type OrderView,
} from "./orders-shared";

// ───────────────────────────── API ─────────────────────────────

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** JSON fetch against our own API; throws ApiError with the server's message on any non-ok answer. */
export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const res = await fetch(path, { cache: "no-store", ...init, headers });
  let json: { ok?: boolean; error?: string } | null = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok || !json?.ok) throw new ApiError(json?.error ?? `Request failed (HTTP ${res.status})`, res.status);
  return json as T;
}

// ───────────────────────────── per-browser storage ─────────────────────────────

const BUYER_STORE = "anchorium-pulse.buyer-orders";
const SPONSOR_STORE = "anchorium-pulse.sponsor-access";

export type BuyerEntry = { id: string; key: string; chainId: number; createdAt: number };
export type SponsorAccess = { expires: string; signature: Hex };

function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStore(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable (private mode): the in-page state still works */
  }
}

function allBuyerEntries(): BuyerEntry[] {
  const raw = readStore<unknown>(BUYER_STORE, []);
  return Array.isArray(raw)
    ? raw.filter((e): e is BuyerEntry => !!e && typeof e.id === "string" && typeof e.key === "string" && typeof e.chainId === "number")
    : [];
}

/** Orders placed from this browser on `chainId`, newest first. */
export function listBuyerOrders(chainId: number): BuyerEntry[] {
  return allBuyerEntries().filter((e) => e.chainId === chainId);
}

export function saveBuyerOrder(entry: BuyerEntry) {
  const rest = allBuyerEntries().filter((e) => !(e.id === entry.id && e.chainId === entry.chainId));
  writeStore(BUYER_STORE, [entry, ...rest].slice(0, 30));
}

export function buyerKeyFor(id: string, chainId: number): string | null {
  return listBuyerOrders(chainId).find((e) => e.id === id)?.key ?? null;
}

export function forgetBuyerOrder(id: string, chainId: number) {
  writeStore(
    BUYER_STORE,
    allBuyerEntries().filter((e) => !(e.id === id && e.chainId === chainId)),
  );
}

function storedSponsorAccess(address: string | null | undefined): SponsorAccess | null {
  if (!address) return null;
  const all = readStore<Record<string, SponsorAccess>>(SPONSOR_STORE, {});
  const a = all?.[address.toLowerCase()];
  if (!a || typeof a.signature !== "string" || Date.parse(a.expires) < Date.now() + 60_000) return null;
  return a;
}

export function sponsorHeaders(address: Address, access: SponsorAccess): Record<string, string> {
  return { "x-sponsor-address": address, "x-sponsor-expires": access.expires, "x-sponsor-signature": access.signature };
}

/** Sponsor Desk access: one free signature per wallet per browser (valid SPONSOR_ACCESS_DAYS days). */
export function useSponsorAccess(address: Address | undefined) {
  const { mutateAsync } = useSignMessage();
  const [access, setAccess] = useState<SponsorAccess | null>(null);
  useEffect(() => setAccess(storedSponsorAccess(address)), [address]);
  const signIn = useCallback(async (): Promise<SponsorAccess | null> => {
    if (!address) return null;
    const expires = new Date(Date.now() + SPONSOR_ACCESS_DAYS * 86_400_000).toISOString();
    const signature = await mutateAsync({ account: address, message: sponsorAccessMessage(address, expires) });
    const next: SponsorAccess = { expires, signature };
    writeStore(SPONSOR_STORE, { ...readStore<Record<string, SponsorAccess>>(SPONSOR_STORE, {}), [address.toLowerCase()]: next });
    setAccess(next);
    return next;
  }, [address, mutateAsync]);
  return { access, signIn };
}

// ───────────────────────────── queries ─────────────────────────────

export function useCheckoutInfo() {
  return useQuery({
    queryKey: ["checkout"],
    refetchInterval: 30_000,
    retry: 0,
    queryFn: async (): Promise<CheckoutInfo> => {
      const res = await fetch("/api/checkout", { cache: "no-store" });
      const json = (await res.json()) as CheckoutInfo & { error?: string };
      if (!Array.isArray(json.items)) throw new Error(json.error ?? "Checkout unavailable");
      return json;
    },
  });
}

export async function fetchOrder(id: string, buyerKey: string | null): Promise<OrderView> {
  const headers: Record<string, string> = buyerKey ? { "x-buyer-key": buyerKey } : {};
  return (await apiJson<{ order: OrderView }>(`/api/orders/${encodeURIComponent(id)}`, { headers })).order;
}

/** One order, re-read every 3 s until it settles (the server re-checks the escrow on-chain on each read). */
export function useOrder(id: string, buyerKey: string | null, enabled = true) {
  return useQuery({
    queryKey: ["order", id, buyerKey],
    enabled,
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (q.state.data && isTerminal(q.state.data.status) ? 15_000 : 3_000),
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    queryFn: () => fetchOrder(id, buyerKey),
  });
}

export function useDesk(address: Address | undefined, access: SponsorAccess | null) {
  return useQuery({
    queryKey: ["desk", address ?? null, access?.signature ?? null],
    placeholderData: keepPreviousData,
    refetchInterval: 4_000,
    retry: 0,
    queryFn: () => {
      const q = new URLSearchParams({ scope: "desk" });
      if (address) {
        q.set("sponsor", address);
        q.set("merchant", address);
      }
      return apiJson<DeskResponse>(`/api/orders?${q.toString()}`, { headers: address && access ? sponsorHeaders(address, access) : {} });
    },
  });
}

/**
 * Chain-aware "now" in unix seconds: the wall clock, pushed forward when the chain runs ahead of it (for example
 * after a local Anvil time warp), so escrow countdowns match what the contract will enforce.
 */
export function useChainNow(): number {
  const { publicClient } = useApp();
  const now = useNow(1000);
  const { data: offset } = useQuery({
    queryKey: ["chain-offset"],
    refetchInterval: 15_000,
    retry: 0,
    queryFn: async () => Number((await publicClient.getBlock({ blockTag: "latest" })).timestamp) - Math.floor(Date.now() / 1000),
  });
  return now + Math.max(0, offset ?? 0);
}

/** Saves a plain-text file in the browser (no server round trip). */
export function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
