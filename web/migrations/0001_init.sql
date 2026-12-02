-- Anchorium Pulse app data on Cloudflare D1 (moved from MongoDB Atlas, 2026-12-02: see docs/evidence/2026-12-02/ws2).
-- Times are unix milliseconds unless the column says _s (seconds). Addresses are lower-case 0x hex.

-- One row per sign-in account. Never stores names or emails (see /privacy).
CREATE TABLE users (
  provider TEXT NOT NULL,
  provider_account_id TEXT NOT NULL,
  wallet_address TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_account_id)
);

-- Funnel steps, stored once per (chain, step, wallet or browser id). No IP, user agent or cookies.
CREATE TABLE funnel (
  id TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  event TEXT NOT NULL,
  address TEXT,
  vid TEXT,
  ref TEXT,
  path TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX funnel_chain_event ON funnel (chain_id, event);

CREATE TABLE feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain_id INTEGER NOT NULL,
  address TEXT,
  rating INTEGER NOT NULL,
  confused TEXT NOT NULL DEFAULT '',
  would_use TEXT NOT NULL,
  tx_hash TEXT,
  ref TEXT,
  at INTEGER NOT NULL
);

CREATE TABLE client_errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain_id INTEGER NOT NULL,
  message TEXT NOT NULL,
  source TEXT,
  path TEXT NOT NULL,
  vid TEXT,
  commit_sha TEXT,
  at INTEGER NOT NULL
);

-- Early testers wall: a name is listed only after the team approves it (consent confirmed in person).
CREATE TABLE testers (
  id TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  approved INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
);

-- Direct UPI (opt-in). Removing your UPI ID deletes the row.
CREATE TABLE upi_payees (
  id TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  address TEXT NOT NULL,
  vpa TEXT NOT NULL,
  name TEXT NOT NULL,
  consent_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- "I've paid" notes from UPI payers: payer-confirmed only, never shown as verified, never in on-chain stats.
CREATE TABLE upi_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain_id INTEGER NOT NULL,
  payee TEXT NOT NULL,
  payer TEXT,
  amount_inr TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  ref TEXT,
  status TEXT NOT NULL DEFAULT 'payer_confirmed',
  at INTEGER NOT NULL
);
CREATE INDEX upi_claims_payee ON upi_claims (chain_id, payee, at DESC);

-- AgentPayHub event index, filled by the Cron Trigger (worker/index.ts scheduled()).
CREATE TABLE idx_state (
  id TEXT PRIMARY KEY,
  last_block INTEGER NOT NULL,
  lock_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  chunk INTEGER NOT NULL DEFAULT 2000,
  last_error TEXT
);

CREATE TABLE idx_events (
  id TEXT PRIMARY KEY,
  chain_id INTEGER NOT NULL,
  hub TEXT NOT NULL,
  name TEXT NOT NULL,
  block INTEGER NOT NULL,
  log_index INTEGER NOT NULL,
  tx_hash TEXT NOT NULL,
  at INTEGER NOT NULL,
  ref_id TEXT,
  args TEXT NOT NULL
);
CREATE INDEX idx_events_name ON idx_events (chain_id, hub, name, block DESC);
CREATE INDEX idx_events_ref ON idx_events (chain_id, hub, ref_id);
CREATE INDEX idx_events_block ON idx_events (chain_id, hub, block DESC, log_index DESC);

-- Which addresses took part in each event (for "my activity").
CREATE TABLE idx_parties (
  event_id TEXT NOT NULL,
  party TEXT NOT NULL,
  block INTEGER NOT NULL,
  log_index INTEGER NOT NULL,
  PRIMARY KEY (party, event_id)
);
CREATE INDEX idx_parties_party ON idx_parties (party, block DESC, log_index DESC);
