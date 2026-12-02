import { db } from "./bindings.server";
import { toUserRecord, type SignInInput } from "./user-record";

export { toUserRecord, type SignInInput, type UserRecord } from "./user-record";

/** Upserts the sign-in record in D1: created_at on first sign-in, last_seen_at every time. */
export async function recordSignIn(input: SignInInput): Promise<void> {
  const r = toUserRecord(input);
  const now = Date.now();
  await db()
    .prepare(
      `INSERT INTO users (provider, provider_account_id, wallet_address, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?4)
       ON CONFLICT (provider, provider_account_id) DO UPDATE SET wallet_address = excluded.wallet_address, last_seen_at = excluded.last_seen_at`,
    )
    .bind(r.provider, r.providerAccountId, r.walletAddress, now)
    .run();
}
