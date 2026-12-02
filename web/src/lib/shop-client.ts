"use client";

import { useQuery } from "@tanstack/react-query";
import type { LinkView, OrderView } from "./shop-shared";

/** Browser helpers for payment links, guest orders and the Sponsor Desk (API: web/worker/routes/shop.ts). */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function apiJson<T>(path: string, init: { method?: string; body?: unknown; key?: string | null } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.key) headers["x-order-key"] = init.key;
  const res = await fetch(path, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    credentials: "same-origin",
    cache: "no-store",
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const json = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as { ok?: boolean; error?: string; notFound?: boolean } & T;
  if (!res.ok || json.ok === false) throw new ApiError(json.error ?? `HTTP ${res.status}`, json.notFound ? 404 : res.status);
  return json;
}

// The guest's private order key lives only in this browser (and in the #k= part of their order link).
const SAVED_ORDERS_SLOT = "ap.guest-orders.v1";
type Saved = { id: string; key: string; at: number };

function readSaved(): Saved[] {
  try {
    return JSON.parse(localStorage.getItem(SAVED_ORDERS_SLOT) ?? "[]") as Saved[];
  } catch {
    return [];
  }
}

export function saveGuestOrder(id: string, key: string): void {
  try {
    const rest = readSaved().filter((s) => s.id !== id);
    localStorage.setItem(SAVED_ORDERS_SLOT, JSON.stringify([{ id, key, at: Date.now() }, ...rest].slice(0, 30)));
  } catch {
    /* private mode: the #k= link still works */
  }
}

export function savedGuestOrders(): Saved[] {
  return readSaved();
}

export function guestKeyFor(id: string): string | null {
  if (typeof window === "undefined") return null;
  const fromHash = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("k");
  if (fromHash) {
    saveGuestOrder(id, fromHash);
    return fromHash;
  }
  return readSaved().find((s) => s.id === id)?.key ?? null;
}

export function useLink(id: string | null) {
  return useQuery({
    queryKey: ["link", id],
    enabled: !!id,
    staleTime: 10_000,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 1,
    queryFn: () => apiJson<{ link: LinkView }>(`/api/links/${id}`).then((r) => r.link),
  });
}

export function useOrder(id: string | null, key: string | null) {
  return useQuery({
    queryKey: ["order", id, key],
    enabled: !!id,
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      return s && ["COMPLETED", "CANCELLED", "EXPIRED", "REFUNDED"].includes(s) ? false : 5_000;
    },
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 1,
    queryFn: () => apiJson<{ order: OrderView }>(`/api/orders/${id}`, { key }).then((r) => r.order),
  });
}

export function linkUrl(origin: string, id: string): string {
  return `${origin}/l/${id}`;
}
