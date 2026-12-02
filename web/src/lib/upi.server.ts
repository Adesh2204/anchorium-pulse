import { getDb, isMongoConfigured } from "./mongodb";
import { normaliseVpa } from "./upi";

/**
 * Direct UPI storage. Two collections, both scoped by chain:
 * - `upi_payees`: one opt-in record per wallet { vpa, name, consentAt }. Written only by that wallet's own signed-in
 *   session, removed (deleted, not flagged) when the owner turns it off.
 * - `upi_claims`: "I've paid" notes from payers. Payer-confirmed only: we can't see bank payments, so these are never
 *   shown as verified and never counted in on-chain stats.
 * In-memory fallback when MongoDB isn't configured (local dev only).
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

type PayeeDoc = UpiPayee & { _id: string; chainId: number; address: string };
type ClaimDoc = UpiClaim & { chainId: number };

const g = globalThis as typeof globalThis & { _apUpi?: { payees: Map<string, PayeeDoc>; claims: ClaimDoc[] } };
const mem = (g._apUpi ??= { payees: new Map<string, PayeeDoc>(), claims: [] as ClaimDoc[] });

const key = (chainId: number, address: string) => `${chainId}:${address.toLowerCase()}`;

export async function getUpiPayee(chainId: number, address: string): Promise<UpiPayee | null> {
  const id = key(chainId, address);
  const doc = isMongoConfigured() ? await (await getDb()).collection<PayeeDoc>("upi_payees").findOne({ _id: id }) : (mem.payees.get(id) ?? null);
  return doc ? { vpa: doc.vpa, name: doc.name, consentAt: doc.consentAt, updatedAt: doc.updatedAt } : null;
}

/** Saves the owner's UPI ID. Caller has already checked the session wallet == `address` and that consent was ticked. */
export async function setUpiPayee(chainId: number, address: string, vpa: string, name: string): Promise<void> {
  const now = new Date();
  const doc: PayeeDoc = { _id: key(chainId, address), chainId, address: address.toLowerCase(), vpa: normaliseVpa(vpa), name: name.trim(), consentAt: now, updatedAt: now };
  if (!isMongoConfigured()) {
    mem.payees.set(doc._id, doc);
    return;
  }
  const { consentAt, ...rest } = doc;
  await (await getDb())
    .collection<PayeeDoc>("upi_payees")
    .updateOne({ _id: doc._id }, { $set: rest, $setOnInsert: { consentAt } }, { upsert: true });
}

/** Deletes the record outright (privacy: removing your UPI ID leaves nothing behind). */
export async function removeUpiPayee(chainId: number, address: string): Promise<void> {
  const id = key(chainId, address);
  if (!isMongoConfigured()) {
    mem.payees.delete(id);
    return;
  }
  await (await getDb()).collection<PayeeDoc>("upi_payees").deleteOne({ _id: id });
}

export async function addUpiClaim(chainId: number, claim: Omit<UpiClaim, "status" | "at">): Promise<void> {
  const doc: ClaimDoc = { ...claim, payee: claim.payee.toLowerCase(), payer: claim.payer?.toLowerCase() ?? null, status: "payer_confirmed", at: new Date(), chainId };
  if (!isMongoConfigured()) {
    mem.claims.push(doc);
    if (mem.claims.length > 2_000) mem.claims.shift();
    return;
  }
  await (await getDb()).collection<ClaimDoc>("upi_claims").insertOne(doc);
}

/** Newest payer-confirmed UPI notes for a recipient (shown only to that recipient). */
export async function listUpiClaims(chainId: number, payee: string, limit = 20): Promise<UpiClaim[]> {
  const p = payee.toLowerCase();
  const rows = isMongoConfigured()
    ? await (await getDb()).collection<ClaimDoc>("upi_claims").find({ chainId, payee: p }).sort({ at: -1 }).limit(limit).toArray()
    : mem.claims.filter((c) => c.chainId === chainId && c.payee === p).sort((a, b) => +b.at - +a.at).slice(0, limit);
  return rows.map(({ payee, amountInr, note, ref, payer, status, at }) => ({ payee, amountInr, note, ref, payer, status, at }));
}
