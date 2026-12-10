import { db } from "./bindings.server";
import { checkoutParams, formEncode, handleStripeEvent as applyEvent, recordPending, type CardLink, type CheckoutSession, type StripeEvent } from "./stripe-core";

/**
 * Stripe card payments on payment links: a payer anywhere pays a link by card (or Apple Pay / Google Pay / Link) on
 * Stripe's hosted Checkout, in their own currency. Plain REST calls with fetch (no SDK) keep the Worker small.
 * The webhook is the only source of truth for "paid": the browser's return from Checkout proves nothing.
 * Pure logic (and its tests) lives in stripe-core.ts.
 *
 * Secrets (wrangler secret put): STRIPE_SECRET_KEY (sk_test_… / sk_live_…), STRIPE_WEBHOOK_SECRET (whsec_…).
 */

export { verifyStripeSignature } from "./stripe-core";

const API = "https://api.stripe.com/v1";

function env(name: string): string | null {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : null;
}

export function stripeEnabled(): boolean {
  return !!env("STRIPE_SECRET_KEY") && !!env("STRIPE_WEBHOOK_SECRET");
}

/** "test" for sk_test_/rk_test_ keys (the page then shows the test card), "live" otherwise, null when card pay is off. */
export function stripeMode(): "test" | "live" | null {
  if (!stripeEnabled()) return null;
  return /^(sk|rk)_live_/.test(env("STRIPE_SECRET_KEY") ?? "") ? "live" : "test";
}

async function stripeGet<T>(path: string): Promise<T> {
  const key = env("STRIPE_SECRET_KEY");
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${key}` } });
  const body = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `Stripe ${res.status}`);
  return body;
}

async function stripePost<T>(path: string, params: Record<string, unknown>): Promise<T> {
  const key = env("STRIPE_SECRET_KEY");
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: formEncode(params).join("&"),
  });
  const body = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `Stripe ${res.status}`);
  return body;
}

/** Creates a hosted Checkout Session for an open link and records it as pending. Returns the Checkout URL. */
export async function createCardCheckout(link: CardLink, siteUrl: string): Promise<string> {
  const s = await stripePost<CheckoutSession>("/checkout/sessions", checkoutParams(link, siteUrl));
  await recordPending(db(), s.id, link);
  if (!s.url) throw new Error("Stripe returned no Checkout URL");
  return s.url;
}

export function handleStripeEvent(event: StripeEvent): Promise<void> {
  return applyEvent(db(), event);
}

export type CardSessionStatus = { status: "pending" | "paid" | "failed"; linkId: string; amountMinor: number; currency: string; payerCountry: string | null };

/**
 * The status of one Checkout Session, for the page the payer returns to. Normally the webhook has already marked it.
 * If it is still pending (webhook delayed, or not delivered to a local dev server), we ask Stripe directly with our
 * secret key, which is as trustworthy as the webhook, and apply the same idempotent update.
 */
export async function cardSessionStatus(sessionId: string): Promise<CardSessionStatus | null> {
  type Row = { link_id: string; status: string; amount_minor: number; currency: string; payer_country: string | null };
  const read = () =>
    db().prepare("SELECT link_id, status, amount_minor, currency, payer_country FROM card_payments WHERE session_id = ?1").bind(sessionId).first<Row>();
  let row = await read();
  if (!row) return null;
  if (row.status === "pending" && stripeEnabled()) {
    try {
      const s = await stripeGet<CheckoutSession & { status?: string }>(`/checkout/sessions/${encodeURIComponent(sessionId)}`);
      const type = s.payment_status === "paid" ? "checkout.session.completed" : s.status === "expired" ? "checkout.session.expired" : null;
      if (type && s.metadata?.link_id === row.link_id) {
        await applyEvent(db(), { id: `reconcile_${sessionId}`, type, data: { object: s } });
        row = (await read()) ?? row;
      }
    } catch (error) {
      console.error("[stripe/reconcile]", (error as Error).message);
    }
  }
  return { status: row.status as CardSessionStatus["status"], linkId: row.link_id, amountMinor: row.amount_minor, currency: row.currency, payerCountry: row.payer_country };
}
