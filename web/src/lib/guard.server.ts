import { NextResponse } from "next/server";
import { getDb, isMongoConfigured } from "./mongodb";

/**
 * Shared guards for public API routes: per-IP rate limits and a JSON-error helper.
 *
 * Rate limits use a fixed window. With MongoDB the count is shared by every serverless instance (collection
 * `rate_limits`, TTL index cleans it up). Without MongoDB, a per-instance in-memory map is used. IPs are only hashed
 * into a short window key and never stored in clear text.
 */
type Bucket = { count: number; resetAt: number };
const memory = new Map<string, Bucket>();
let ttlIndexReady: Promise<unknown> | null = null;

export function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] ?? request.headers.get("x-real-ip") ?? "local").trim().slice(0, 64);
}

async function hashKey(value: string): Promise<string> {
  const data = new TextEncoder().encode(`ap-rl:${value}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest).slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** True if the caller is within `limit` requests per `windowSec` for this route `name`. */
export async function rateLimit(request: Request, name: string, limit: number, windowSec: number): Promise<boolean> {
  const now = Date.now();
  const windowStart = Math.floor(now / (windowSec * 1000)) * windowSec * 1000;
  const key = `${name}:${await hashKey(clientIp(request))}:${windowStart}`;
  if (isMongoConfigured()) {
    try {
      const db = await getDb();
      const col = db.collection<{ _id: string; count: number; expiresAt: Date }>("rate_limits");
      ttlIndexReady ??= col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => null);
      const doc = await col.findOneAndUpdate(
        { _id: key },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(windowStart + windowSec * 1000 * 2) } },
        { upsert: true, returnDocument: "after" },
      );
      return (doc?.count ?? 1) <= limit;
    } catch {
      // Database hiccup: fall through to the in-memory limiter rather than failing open completely.
    }
  }
  const bucket = memory.get(key);
  if (!bucket || bucket.resetAt <= now) {
    memory.set(key, { count: 1, resetAt: windowStart + windowSec * 1000 });
    if (memory.size > 5_000) for (const [k, b] of memory) if (b.resetAt <= now) memory.delete(k);
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

export const NO_STORE = { "Cache-Control": "no-store" } as const;

export function tooMany(): NextResponse {
  return NextResponse.json({ ok: false, error: "Too many requests. Please wait a minute and try again." }, { status: 429, headers: { ...NO_STORE, "Retry-After": "60" } });
}

export function bad(error: string, status = 400): NextResponse {
  return NextResponse.json({ ok: false, error }, { status, headers: NO_STORE });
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
