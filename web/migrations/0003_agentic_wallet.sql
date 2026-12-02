-- Agentic Wallet support (2026-12-02). The Agentic Wallet signs contract calls through the baw CLI only: no website
-- sign-in. So payment links are created by any signed-in user (Google, GitHub or wallet) for an opted-in .ai name, and
-- sponsors prove themselves on-chain (the escrow's memo commits to their UPI ID) instead of with a session.

ALTER TABLE pay_links ADD COLUMN creator_sub TEXT;
UPDATE pay_links SET creator_sub = 'wallet:' || owner WHERE creator_sub IS NULL;
CREATE INDEX pay_links_creator ON pay_links (creator_sub, created_at DESC);

-- Sponsor terms are accepted in the Sponsor Desk UI (and by the agent skill) right before locking an escrow.
DROP TABLE sponsors;
