-- Stripe card payments on payment links (cross-border, 2026-12-10). Times are unix milliseconds.
-- One row per Checkout Session. Stripe keeps the payer's name and address for the export record; we keep only the
-- billing country, so the dashboard can show where payments came from.
CREATE TABLE card_payments (
  session_id TEXT PRIMARY KEY,
  payment_intent TEXT,
  link_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  presentment_minor INTEGER,
  presentment_currency TEXT,
  payer_country TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX card_payments_link ON card_payments (link_id, created_at DESC);
