import { getDb, isMongoConfigured } from "./mongodb";
import { toUserRecord, type SignInInput } from "./user-record";

export { toUserRecord, type SignInInput, type UserRecord } from "./user-record";

/** Upserts the sign-in record: createdAt on first sign-in, lastSeenAt every time. A no-op without MONGODB_URI. */
export async function recordSignIn(input: SignInInput): Promise<void> {
  if (!isMongoConfigured()) return;
  const record = toUserRecord(input);
  const now = new Date();
  const db = await getDb();
  await db.collection("users").updateOne(
    { provider: record.provider, providerAccountId: record.providerAccountId },
    { $set: { walletAddress: record.walletAddress, lastSeenAt: now }, $setOnInsert: { provider: record.provider, providerAccountId: record.providerAccountId, createdAt: now } },
    { upsert: true },
  );
}

/**
 * Records a sign-in without ever slowing it down. A database outage must not block signing in, so the write gets at
 * most `budgetMs`; on Cloudflare Workers it keeps running in the background (waitUntil) after the response is sent.
 */
export async function recordSignInSoon(input: SignInInput, budgetMs = 1_500): Promise<void> {
  const write = recordSignIn(input).catch((error: unknown) => {
    console.warn(`[auth] sign-in not recorded: ${error instanceof Error ? error.message : "unknown error"}`);
  });
  try {
    if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") {
      const { getCloudflareContext } = await import("@opennextjs/cloudflare");
      (getCloudflareContext().ctx as unknown as { waitUntil(p: Promise<unknown>): void }).waitUntil(write);
      return;
    }
  } catch {
    /* not inside a request context: fall through to the bounded wait */
  }
  await Promise.race([write, new Promise<void>((resolve) => setTimeout(resolve, budgetMs))]);
}
