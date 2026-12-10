import type { D1Database } from "./bindings.server";

/**
 * The pure part of Stripe card payments: request encoding, Checkout params, webhook signatures and event handling.
 * No runtime imports, so `node --test` runs it directly (tests/stripe.test.mjs). The Worker wiring (secrets, fetch,
 * the D1 binding) lives in stripe.server.ts.
 */

const TOLERANCE_S = 300;

/** Nested params → Stripe's form encoding: {a: {b: 1}, c: [{d: 2}]} → a[b]=1&c[0][d]=2. */
export function formEncode(params: Record<string, unknown>, prefix = ""): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) =>
        out.push(...(typeof item === "object" && item !== null ? formEncode(item as Record<string, unknown>, `${key}[${i}]`) : [`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`])),
      );
    } else if (typeof v === "object") out.push(...formEncode(v as Record<string, unknown>, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out;
}

export type CardLink = { id: string; fiat: string; amountMinor: number; note: string; payee: string };

/** The Checkout Session params for a link: one line item, export-ready (billing address + description), local currency. */
export function checkoutParams(link: CardLink, siteUrl: string): Record<string, unknown> {
  const what = link.note || `Payment request ${link.id}`;
  return {
    mode: "payment",
    line_items: [{ quantity: 1, price_data: { currency: link.fiat.toLowerCase(), unit_amount: link.amountMinor, product_data: { name: `${what} · ${link.payee}` } } }],
    billing_address_collection: "required",
    payment_intent_data: { description: `Export of services: ${what}`, metadata: { link_id: link.id } },
    adaptive_pricing: { enabled: true },
    client_reference_id: link.id,
    metadata: { link_id: link.id },
    success_url: `${siteUrl}/l/${link.id}?paid=card&session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${siteUrl}/l/${link.id}`,
  };
}

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Verifies a `Stripe-Signature` header (t=…,v1=…[,v1=…]) over the raw body: HMAC-SHA256 of `${t}.${body}`, any v1 may
 * match, and t must be within 5 minutes of now.
 */
export async function verifyStripeSignature(rawBody: string, header: string | null, secret: string, nowS = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!header) return false;
  const parts = header.split(",").map((p) => {
    const i = p.indexOf("=");
    return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
  });
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!Number.isFinite(t) || !sigs.length || Math.abs(nowS - t) > TOLERANCE_S) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${rawBody}`)));
  return sigs.some((s) => safeEqual(s, want));
}

export type CheckoutSession = {
  id: string;
  url?: string | null;
  payment_intent?: string | null;
  payment_status?: string;
  amount_total?: number | null;
  currency?: string | null;
  metadata?: Record<string, string> | null;
  customer_details?: { address?: { country?: string | null } | null } | null;
  presentment_details?: { presentment_amount: number; presentment_currency: string } | null;
};
export type StripeEvent = { id: string; type: string; data: { object: CheckoutSession } };

/** Records a just-created Checkout Session as pending. */
export async function recordPending(database: D1Database, sessionId: string, link: CardLink, now = Date.now()): Promise<void> {
  await database
    .prepare("INSERT OR IGNORE INTO card_payments (session_id, link_id, amount_minor, currency, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?5)")
    .bind(sessionId, link.id, link.amountMinor, link.fiat, now)
    .run();
}

/** Applies one verified webhook event. Idempotent: replays change nothing; paid_count goes up once per session. */
export async function handleStripeEvent(database: D1Database, event: StripeEvent, now = Date.now()): Promise<void> {
  const s = event.data?.object;
  const linkId = s?.metadata?.link_id;
  if (!s || !linkId || !s.id?.startsWith("cs_")) return;
  const paid = (event.type === "checkout.session.completed" && s.payment_status === "paid") || event.type === "checkout.session.async_payment_succeeded";
  const failed = event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.expired";
  if (!paid && !failed) return;
  await database
    .prepare(
      "INSERT INTO card_payments (session_id, link_id, amount_minor, currency, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?5) ON CONFLICT(session_id) DO NOTHING",
    )
    .bind(s.id, linkId, s.amount_total ?? 0, (s.currency ?? "").toUpperCase(), now)
    .run();
  // Only a row that isn't paid yet changes, so a late failure can't undo a payment and a replay can't count it twice.
  const upd = await database
    .prepare(
      "UPDATE card_payments SET status = ?2, payment_intent = ?3, payer_country = ?4, presentment_minor = ?5, presentment_currency = ?6, updated_at = ?7 WHERE session_id = ?1 AND status != 'paid'",
    )
    .bind(
      s.id,
      paid ? "paid" : "failed",
      s.payment_intent ?? null,
      s.customer_details?.address?.country ?? null,
      s.presentment_details?.presentment_amount ?? null,
      s.presentment_details?.presentment_currency?.toUpperCase() ?? null,
      now,
    )
    .run();
  if (paid && upd.meta.changes) await database.prepare("UPDATE pay_links SET paid_count = paid_count + 1 WHERE id = ?1").bind(linkId).run();
}
