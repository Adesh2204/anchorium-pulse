import { db } from "./bindings.server";
import { normaliseVpa } from "./upi";

/**
 * Direct UPI storage in D1, scoped by chain:
 * - `upi_payees`: one opt-in row per wallet { vpa, name, consent_at }. Written only by that wallet's own signed-in
 *   session, deleted (not flagged) when the owner turns it off.
 * - `upi_claims`: "I've paid" notes from payers. Payer-confirmed only: we can't see bank payments, so these are never
 *   shown as verified and never counted in on-chain stats.
 */

export type UpiPayee = { vpa: string; name: string; consentAt: Date; updatedAt: Date };
export type UpiClaim = {
  payee: string;
  amountInr: string;
  note: string;
  ref: string | null;
  payer: string | null;
  status: "payer_confirmed";
  at: Date;
};

const key = (chainId: number, address: string) => `${chainId}:${address.toLowerCase()}`;

export async function getUpiPayee(chainId: number, address: string): Promise<UpiPayee | null> {
  const row = await db()
    .prepare("SELECT vpa, name, consent_at, updated_at FROM upi_payees WHERE id = ?1")
    .bind(key(chainId, address))
    .first<{ vpa: string; name: string; consent_at: number; updated_at: number }>();
  return row ? { vpa: row.vpa, name: row.name, consentAt: new Date(row.consent_at), updatedAt: new Date(row.updated_at) } : null;
}

/** Saves the owner's UPI ID. Caller has already checked the session wallet == `address` and that consent was ticked. */
export async function setUpiPayee(chainId: number, address: string, vpa: string, name: string): Promise<void> {
  const now = Date.now();
  await db()
    .prepare(
      `INSERT INTO upi_payees (id, chain_id, address, vpa, name, consent_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
       ON CONFLICT (id) DO UPDATE SET vpa = excluded.vpa, name = excluded.name, updated_at = excluded.updated_at`,
    )
    .bind(key(chainId, address), chainId, address.toLowerCase(), normaliseVpa(vpa), name.trim(), now)
    .run();
}

/** Deletes the row outright (privacy: removing your UPI ID leaves nothing behind). */
export async function removeUpiPayee(chainId: number, address: string): Promise<void> {
  await db().prepare("DELETE FROM upi_payees WHERE id = ?1").bind(key(chainId, address)).run();
}

export async function addUpiClaim(chainId: number, claim: Omit<UpiClaim, "status" | "at">): Promise<void> {
  await db()
    .prepare("INSERT INTO upi_claims (chain_id, payee, payer, amount_inr, note, ref, status, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'payer_confirmed', ?7)")
    .bind(chainId, claim.payee.toLowerCase(), claim.payer?.toLowerCase() ?? null, claim.amountInr, claim.note, claim.ref, Date.now())
    .run();
}

/** Newest payer-confirmed UPI notes for a recipient (shown only to that recipient). */
export async function listUpiClaims(chainId: number, payee: string, limit = 20): Promise<UpiClaim[]> {
  const { results } = await db()
    .prepare("SELECT payee, payer, amount_inr, note, ref, at FROM upi_claims WHERE chain_id = ?1 AND payee = ?2 ORDER BY at DESC LIMIT ?3")
    .bind(chainId, payee.toLowerCase(), limit)
    .all<{ payee: string; payer: string | null; amount_inr: string; note: string; ref: string | null; at: number }>();
  return results.map((r) => ({ payee: r.payee, amountInr: r.amount_inr, note: r.note, ref: r.ref, payer: r.payer, status: "payer_confirmed", at: new Date(r.at) }));
}
