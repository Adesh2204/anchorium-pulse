// Unit tests for Stripe card payments on payment links. Run: npm run test:unit
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { checkoutParams, formEncode, handleStripeEvent, verifyStripeSignature } from "../src/lib/stripe-core.ts";

const SECRET = "whsec_test_secret";
const sign = (body, t, secret = SECRET) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;

test("signature: a valid header passes", async () => {
  const body = '{"id":"evt_1"}';
  const t = 1_800_000_000;
  assert.equal(await verifyStripeSignature(body, sign(body, t), SECRET, t), true);
});

test("signature: wrong secret, changed body, missing header and stale timestamp all fail", async () => {
  const body = '{"id":"evt_1"}';
  const t = 1_800_000_000;
  assert.equal(await verifyStripeSignature(body, sign(body, t, "whsec_other"), SECRET, t), false);
  assert.equal(await verifyStripeSignature(body + " ", sign(body, t), SECRET, t), false);
  assert.equal(await verifyStripeSignature(body, null, SECRET, t), false);
  assert.equal(await verifyStripeSignature(body, `t=${t}`, SECRET, t), false);
  assert.equal(await verifyStripeSignature(body, sign(body, t), SECRET, t + 301), false);
  assert.equal(await verifyStripeSignature(body, sign(body, t), SECRET, t - 301), false);
});

test("signature: any of several v1 signatures may match (secret rotation)", async () => {
  const body = "{}";
  const t = 1_800_000_000;
  const good = sign(body, t).split(",")[1];
  assert.equal(await verifyStripeSignature(body, `t=${t},v1=${"0".repeat(64)},${good}`, SECRET, t), true);
});

test("formEncode: nested objects and arrays in Stripe's bracket form", () => {
  const out = formEncode({ mode: "payment", line_items: [{ quantity: 1, price_data: { currency: "usd" } }], skip: null, meta: { a: "x y" } });
  assert.deepEqual(out, ["mode=payment", "line_items%5B0%5D%5Bquantity%5D=1", "line_items%5B0%5D%5Bprice_data%5D%5Bcurrency%5D=usd", "meta%5Ba%5D=x%20y"]);
});

test("checkout params: link amount and currency, export fields, return URLs", () => {
  const p = checkoutParams({ id: "abcdefghjk", fiat: "USD", amountMinor: 5000, note: "Logo design", payee: "parth.ai" }, "https://pulse.example");
  assert.equal(p.mode, "payment");
  assert.deepEqual(p.line_items, [{ quantity: 1, price_data: { currency: "usd", unit_amount: 5000, product_data: { name: "Logo design · parth.ai" } } }]);
  assert.equal(p.billing_address_collection, "required");
  assert.equal(p.payment_intent_data.description, "Export of services: Logo design");
  assert.equal(p.metadata.link_id, "abcdefghjk");
  assert.equal(p.success_url, "https://pulse.example/l/abcdefghjk?paid=card&session={CHECKOUT_SESSION_ID}");
  assert.equal(p.cancel_url, "https://pulse.example/l/abcdefghjk");
});

// ---- webhook events against a real SQLite database with every D1 migration applied ----

function d1() {
  const sqlite = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) sqlite.exec(readFileSync(new URL(f, dir), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...args), success: true, meta: {} }),
    run: async () => {
      const r = sqlite.prepare(sql).run(...args);
      return { results: [], success: true, meta: { changes: Number(r.changes) } };
    },
  });
  sqlite
    .prepare("INSERT INTO pay_links (id, chain_id, owner, fiat, amount_minor, note, status, created_at) VALUES ('abcdefghjk', 56, '0x0000000000000000000000000000000000000001', 'USD', 5000, 'Logo', 'open', 0)")
    .run();
  return { sqlite, database: { prepare: (sql) => stmt(sql), batch: async () => [] } };
}

const session = (over = {}) => ({
  id: "cs_test_123",
  payment_intent: "pi_123",
  payment_status: "paid",
  amount_total: 5000,
  currency: "usd",
  metadata: { link_id: "abcdefghjk" },
  customer_details: { address: { country: "GB" } },
  presentment_details: { presentment_amount: 3950, presentment_currency: "gbp" },
  ...over,
});

test("webhook: completed + paid records the payment once, even when Stripe resends it", async () => {
  const { sqlite, database } = d1();
  const evt = { id: "evt_1", type: "checkout.session.completed", data: { object: session() } };
  await handleStripeEvent(database, evt);
  await handleStripeEvent(database, evt);
  const row = sqlite.prepare("SELECT * FROM card_payments").get();
  assert.equal(row.status, "paid");
  assert.equal(row.payer_country, "GB");
  assert.equal(row.presentment_currency, "GBP");
  assert.equal(row.presentment_minor, 3950);
  assert.equal(sqlite.prepare("SELECT paid_count FROM pay_links WHERE id = 'abcdefghjk'").get().paid_count, 1);
});

test("webhook: an unpaid completion waits; async success then counts it", async () => {
  const { sqlite, database } = d1();
  await handleStripeEvent(database, { id: "evt_1", type: "checkout.session.completed", data: { object: session({ payment_status: "unpaid" }) } });
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM card_payments").get().n, 0);
  await handleStripeEvent(database, { id: "evt_2", type: "checkout.session.async_payment_succeeded", data: { object: session() } });
  assert.equal(sqlite.prepare("SELECT status FROM card_payments").get().status, "paid");
  assert.equal(sqlite.prepare("SELECT paid_count FROM pay_links").get().paid_count, 1);
});

test("webhook: a late failure never undoes a paid payment, and other events are ignored", async () => {
  const { sqlite, database } = d1();
  await handleStripeEvent(database, { id: "evt_1", type: "checkout.session.completed", data: { object: session() } });
  await handleStripeEvent(database, { id: "evt_2", type: "checkout.session.expired", data: { object: session() } });
  await handleStripeEvent(database, { id: "evt_3", type: "customer.created", data: { object: { id: "cus_1" } } });
  await handleStripeEvent(database, { id: "evt_4", type: "checkout.session.completed", data: { object: session({ id: "cs_other", metadata: {} }) } });
  assert.equal(sqlite.prepare("SELECT status FROM card_payments WHERE session_id = 'cs_test_123'").get().status, "paid");
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM card_payments").get().n, 1);
  assert.equal(sqlite.prepare("SELECT paid_count FROM pay_links").get().paid_count, 1);
});
