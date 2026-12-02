"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { OAuthProviderId } from "./auth-shared";

/**
 * Browser side of sign-in (the server side is web/worker/auth.ts). Pages are static, so the session is read with one
 * small request after the page loads: GET /api/auth/session.
 */

export type SessionUser = { provider: string; address: string | null; name: string | null };
type SessionResponse = { user: SessionUser | null; providers: string[] };

export function useSession(): {
  status: "loading" | "authenticated" | "unauthenticated";
  user: SessionUser | null;
  providers: OAuthProviderId[];
  refresh: () => Promise<unknown>;
} {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["session"],
    staleTime: 60_000,
    retry: 1,
    queryFn: async (): Promise<SessionResponse> => {
      const res = await fetch("/api/auth/session", { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) throw new Error(`session: HTTP ${res.status}`);
      return (await res.json()) as SessionResponse;
    },
  });
  const user = q.data?.user ?? null;
  return {
    status: q.isPending ? "loading" : user ? "authenticated" : "unauthenticated",
    user,
    providers: (q.data?.providers ?? []).filter((p): p is OAuthProviderId => p === "google" || p === "github"),
    refresh: () => qc.invalidateQueries({ queryKey: ["session"] }),
  };
}

/** Wallet sign-in: the SIWE message and the wallet's signature. Throws with a readable message on failure. */
export async function signInWithWallet(message: string, signature: string): Promise<void> {
  const res = await fetch("/api/auth/wallet", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, signature }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? "That wallet signature couldn't be verified. Please try again.");
  }
}

/** Google / GitHub: a full-page redirect to the provider, then back to `callbackUrl`. */
export function signInWithProvider(id: OAuthProviderId, callbackUrl: string): void {
  window.location.href = `/api/auth/signin/${id}?callbackUrl=${encodeURIComponent(callbackUrl)}`;
}

export async function signOut(redirectTo = "/"): Promise<void> {
  await fetch("/api/auth/signout", { method: "POST", credentials: "same-origin" }).catch(() => null);
  window.location.href = redirectTo;
}

/**
 * The id segment of a page whose URL carries one (/pay/<name>, /split/<id>…). Those pages are one prebuilt shell
 * per route, so the id is read from the address bar after the page loads (null until then).
 */
export function usePathSegment(position: number): string | null {
  const pathname = usePathname();
  const [value, setValue] = useState<string | null>(null);
  useEffect(() => {
    const seg = window.location.pathname.split("/").filter(Boolean)[position];
    let decoded: string | null = null;
    try {
      decoded = seg ? decodeURIComponent(seg) : null;
    } catch {
      decoded = null;
    }
    setValue(decoded);
  }, [pathname, position]);
  return value;
}
