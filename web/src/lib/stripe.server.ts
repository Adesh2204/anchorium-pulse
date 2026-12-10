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
