import { bindings, type RateLimitBinding } from "./bindings.server";

/**
 * Shared guards for the public API: per-IP rate limits and JSON responses.
 *
 * Rate limits use the Workers Rate Limiting binding (counted at Cloudflare's edge, free, no database writes). Three
 * tiers are configured in wrangler.jsonc: read (120/min), write (20/min) and strict (5/min). The key is a short hash of
 * the IP and the route name, so IPs are never stored.
 */

export type Tier = "read" | "write" | "strict";

export function clientIp(request: Request): string {
  return (request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? "local").trim().slice(0, 64);
}

async function hashKey(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`ap-rl:${value}`));
  return Array.from(new Uint8Array(digest).slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** True if the caller is within the tier's limit for this route `name`. Fails open if the binding is missing. */
export async function rateLimit(request: Request, name: string, tier: Tier = "read"): Promise<boolean> {
  let binding: RateLimitBinding | undefined;
  try {
    const b = bindings();
    binding = tier === "read" ? b.RL_READ : tier === "write" ? b.RL_WRITE : b.RL_STRICT;
  } catch {
    return true;
  }
  if (!binding) return true;
  try {
    const { success } = await binding.limit({ key: `${name}:${await hashKey(clientIp(request))}` });
    return success;
  } catch {
    return true;
  }
}

export const NO_STORE = { "Cache-Control": "no-store" } as const;

export function json(body: unknown, status = 200, headers: Record<string, string> = NO_STORE): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
}

export function tooMany(): Response {
  return json({ ok: false, error: "Too many requests. Please wait a minute and try again." }, 429, { ...NO_STORE, "Retry-After": "60" });
}

export function bad(error: string, status = 400): Response {
  return json({ ok: false, error }, status);
}

/** Team wallets (lower-case) excluded from every user count we report. */
export function teamWallets(): Set<string> {
  const raw = process.env["TEAM_WALLETS"] ?? "";
  return new Set(
    raw
      .split(",")
      .map((a) => a.trim().toLowerCase())
      .filter((a) => /^0x[0-9a-f]{40}$/.test(a)),
  );
}

const MAX_BODY_BYTES = 16_384;

/** Small JSON request bodies only; anything unparsable becomes null (and fails validation as a 400). */
export async function readJsonBody(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return null;
  try {
    const text = await request.text();
    return text.length > MAX_BODY_BYTES ? null : JSON.parse(text);
  } catch {
    return null;
  }
}
