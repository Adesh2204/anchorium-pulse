"use client";

/**
 * First-party funnel events. Each event stores only: the event name, a random per-browser id, the wallet address
 * (when connected), the invite ref (?ref=name.ai) and the chain. There are no cookies, no IP storage and no third parties.
 * The privacy note on /start says exactly this.
 */
export type FunnelEvent =
  | "visit"
  | "wallet_connected"
  | "right_chain"
  | "has_agent_id"
  | "claim_started"
  | "claim_completed"
  | "profile_activated"
  | "first_tx_sent"
  | "shared_link"
  | "feedback_sent";

const VID_KEY = "ap-vid";
const REF_KEY = "ap-ref";
const SENT_KEY = "ap-sent";

function store(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Random, anonymous per-browser id (no personal data). */
export function visitorId(): string {
  const s = store();
  let id = s?.getItem(VID_KEY) ?? null;
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
    try {
      s?.setItem(VID_KEY, id);
    } catch {
      /* private mode: a fresh id per page load is fine */
    }
  }
  return id;
}

/** Keeps the first invite ref this browser arrived with (`/?ref=priya.ai`): attribution only, no rewards. */
export function captureRef(search: string): string | null {
  const raw = new URLSearchParams(search).get("ref");
  const ref = raw && /^[a-z0-9-]{1,63}(\.ai)?$/i.test(raw.trim()) ? raw.trim().toLowerCase().replace(/\.ai$/, "") : null;
  const s = store();
  if (ref && !s?.getItem(REF_KEY)) {
    try {
      s?.setItem(REF_KEY, ref);
    } catch {
      /* ignore */
    }
  }
  return s?.getItem(REF_KEY) ?? ref;
}

export function storedRef(): string | null {
  return store()?.getItem(REF_KEY) ?? null;
}

function sentSet(): Set<string> {
  try {
    return new Set(JSON.parse(store()?.getItem(SENT_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/** Sends a funnel event once per browser + wallet (repeat calls are no-ops). Never throws. */
export function track(event: FunnelEvent, opts: { address?: string | null; chainId?: number; once?: boolean } = {}) {
  try {
    if (typeof window === "undefined") return;
    const address = opts.address?.toLowerCase() ?? null;
    const key = `${event}:${address ?? ""}:${opts.chainId ?? ""}`;
    const sent = sentSet();
    if (opts.once !== false && sent.has(key)) return;
    sent.add(key);
    try {
      store()?.setItem(SENT_KEY, JSON.stringify([...sent].slice(-200)));
    } catch {
      /* ignore */
    }
    const body = JSON.stringify({ event, vid: visitorId(), address, ref: storedRef(), chainId: opts.chainId ?? null, path: location.pathname });
    const blob = new Blob([body], { type: "application/json" });
    if (!navigator.sendBeacon?.("/api/events", blob)) {
      void fetch("/api/events", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => {});
    }
  } catch {
    /* analytics must never break the app */
  }
}

/** Reports an uncaught client error (message + path only) to /api/client-errors. */
export function reportClientError(message: string, source?: string) {
  try {
    const body = JSON.stringify({ message: message.slice(0, 500), source: source?.slice(0, 200) ?? null, path: location.pathname, vid: visitorId() });
    void fetch("/api/client-errors", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => {});
  } catch {
    /* ignore */
  }
}
