-- Payment links, Sponsor Desk opt-in and guest orders (WS3, 2026-12-02). Times are unix milliseconds.

-- "Request money": a signed-in user with an activated profile asks for a fixed amount and shares the link.
CREATE TABLE pay_links (
  id TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  owner TEXT NOT NULL,
  owner_handle TEXT,
  fiat TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  paid_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX pay_links_owner ON pay_links (chain_id, owner, created_at DESC);

-- On-chain payments made through a link (one row per transaction, verified from its PaymentSent event).
CREATE TABLE link_payments (
  tx_hash TEXT PRIMARY KEY,
  link_id TEXT NOT NULL,
  payer TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX link_payments_link ON link_payments (link_id, at DESC);

-- Sponsors who accepted the Sponsor Desk terms. Deleting the row opts out.
CREATE TABLE sponsors (
  id TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  address TEXT NOT NULL,
  terms_version INTEGER NOT NULL,
  accepted_at INTEGER NOT NULL
);

-- Guest Checkout: a guest without a wallet pays a payment link through a verified sponsor.
--   OPEN → ACCEPTED (a sponsor reserved it) → ESCROW_LOCKED (escrow verified on-chain) → PAYMENT_REPORTED (guest sent
--   the UPI reference) → COMPLETED (escrow released to the seller). Side exits: CANCELLED, EXPIRED, REFUNDED.
CREATE TABLE guest_orders (
  id TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  hub TEXT NOT NULL,
  link_id TEXT NOT NULL,
  seller TEXT NOT NULL,
  seller_handle TEXT,
  fiat TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  amount_inr_paise INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  buyer_name TEXT NOT NULL DEFAULT '',
  buyer_key_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  sponsor TEXT,
  sponsor_handle TEXT,
  sponsor_vpa TEXT,
  sponsor_upi_name TEXT,
  accepted_until INTEGER,
  escrow_id TEXT UNIQUE,
  escrow_tx TEXT,
  escrow_token TEXT,
  escrow_amount_wei TEXT,
  escrow_deadline INTEGER,
  upi_ref TEXT,
  release_tx TEXT,
  synced_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX guest_orders_status ON guest_orders (chain_id, status, created_at DESC);
CREATE INDEX guest_orders_link ON guest_orders (link_id, created_at DESC);
CREATE INDEX guest_orders_seller ON guest_orders (seller, created_at DESC);
CREATE INDEX guest_orders_sponsor ON guest_orders (sponsor, updated_at DESC);
