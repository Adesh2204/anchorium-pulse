# Anchorium Pulse

**Pay any .ai name in rupees, safely.** Instant payments, escrow that builds a soulbound trust score, split bills and
payment links between verified Agent IDs on BNB Smart Chain, even for people with no crypto wallet.

## Try it live

| | |
|---|---|
| App | <https://anchorium-pulse.anchorium-pulse-web.workers.dev> |
| Contract (BscScan, verified) | `https://bscscan.com/address/<HUB_ADDRESS>#code` (published at launch: until then the app says "Payments open very soon") |
| Health | <https://anchorium-pulse.anchorium-pulse-web.workers.dev/api/health> |
| Hackathon submission | [SUBMISSION.md](SUBMISSION.md) |

**3 steps**

1. **Get your .ai Agent ID** in the Binance App: Wallet → the Agent ID banner on the Wallet home screen (one per person,
   non-transferable; [official announcement](https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf)).
2. **Connect your AI agent** (your Agent ID lives on the Agentic Wallet, which signs through it):
   ```bash
   npx skills add binance/binance-skills-hub/skills/binance-web3/binance-agentic-wallet
   npx skills add Adesh2204/anchorium-pulse/skill/anchorium-pulse
   ```
   Turn on Developer Mode in the Agentic Wallet settings.
3. **Tell your agent:** "Activate my Anchorium Pulse profile", then "Pay friend.ai ₹50", "Split ₹400 between 4
   people" or "Lock ₹500 in escrow for friend.ai for 48 hours". Every step shows a preview and waits for your
   "yes". To request money, sign in on the website, open **Orders** and share the payment link.

> **Risk note:** hackathon project, **not audited**. Use small amounts (₹10–₹50). Payments are final once confirmed
> on-chain. Anchorium Pulse never holds your money, never asks for a seed phrase or private key, and charges no fee.

### Mainnet smoke test

| Action | Tx hash |
|---|---|
| Activate profile | `<TX_HASH>` |
| ₹10 instant pay, BNB | `<TX_HASH>` |
| ₹10 instant pay, USDT (approve + pay) | `<TX_HASH>` |
| 2-person split (create + 2 shares) | `<TX_HASH>` |
| Escrow: create → release | `<TX_HASH>` |
| Payment link paid | `<TX_HASH>` |
| Guest order: sponsor lock → release | `<TX_HASH>` |

The same flows passed through the real UI on a mainnet fork: [docs/evidence/fork](docs/evidence/fork/README.md).

## What it does

| | |
|---|---|
| **Instant Pay** | Pay a `.ai` name in ₹ / $ / €, settled in BNB or USDT. The fiat amount is stored on-chain as the receipt label; a shareable receipt image is drawn in your browser. |
| **Smart Escrow** | Lock funds until you release them, the payee cancels, or the deadline passes (then anyone refunds you). Each new payer's first release adds +1 to the payee's soulbound **trust score**. |
| **Split Bill** | One link; 2 to 50 people each pay a share from their own Agent ID. It closes itself when full. |
| **Payment links** | "Request money" for a fixed amount. Payable with a wallet, by UPI (if you added a UPI ID), or with no wallet. |
| **Guest Checkout** | No wallet? A verified Agent ID **sponsor** locks the amount in escrow for the seller; you pay the sponsor by UPI; the sponsor releases. Capped at ₹2,000. |
| **UPI direct** | Opt in with your UPI ID and your pay page gets a UPI tab (intent link + QR), marked "confirmed by payer" and never counted as on-chain. |
| **AI agent CLI** | Every action is one `baw contract-call`. `/agents` has copy-paste commands and the downloadable `SKILL.md`. |

Profiles are strictly opt-in: nobody can look up a holder who hasn't turned on payments.

## How it is built

```
contracts/   AgentPayHub (Solidity 0.8.24, Foundry): unit, fuzz, invariant and mainnet-fork tests
web/         Next.js static export (pages) + worker/ (Hono API Worker) on Cloudflare Workers Free, D1 database
skill/       The agent skill (SKILL.md + calldata encoder) for the Agentic Wallet CLI
scripts/     set-hub (launch switch), fork-e2e (UI rehearsal), loadtest, crawl, test-auth, deploy-cost
docs/        LAUNCH_DAY, DEPLOY, RUNBOOK, evidence/
```

- **Pages are static files** served by Workers Static Assets: 0 Worker CPU per page view.
- **The API Worker** (~150 KiB gzip) handles quotes, sign-in (Sign-In with Ethereum, Google, GitHub; HMAC session
  cookie), payment links, guest orders and the Sponsor Desk. Every money step is verified on-chain before the UI moves on.
- **D1** stores sign-ins, funnel steps, feedback, UPI opt-ins, links and orders. A **Cron Trigger** indexes hub events
  for activity and team-excluded public stats.
- Load test on Workers Free: 600 requests at 30 rps, **0 errors, CPU p99 3.5 ms**
  ([measurements](docs/evidence/2026-12-02/ws2/measurements.md)).

Architecture diagram and the full Agent ID story: [SUBMISSION.md](SUBMISSION.md).

## Develop

```bash
# Contracts
cd contracts && forge test

# Web: pages on :3000 (next dev) and the API Worker on :8787 (wrangler dev, local D1)
cd web && npm ci
printf 'AUTH_SECRET=%s\n' "$(openssl rand -hex 32)" > .dev.vars      # local-only secret
npx wrangler d1 migrations apply anchorium-pulse --local
npm run deploy:dry && npx wrangler dev                                # static build + Worker, http://127.0.0.1:8787

# Checks (the same as CI)
npm run lint && npm run typecheck && npm run test:unit && npm run deploy:dry
```

Rehearse every flow for free on a local mainnet fork: [docs/LAUNCH_DAY.md](docs/LAUNCH_DAY.md#rehearse-on-a-fork-no-money-no-keys).
Secrets never go in git: run `scripts/install-hooks.sh` once (gitleaks pre-commit hook); CI scans every push.

## Deploy

`cd web && npm run deploy` builds with the values in `web/wrangler.jsonc`, checks the bundle for forbidden content,
applies D1 migrations and deploys. Launch day (contract deploy → one-command switch): [docs/LAUNCH_DAY.md](docs/LAUNCH_DAY.md).
Operations: [docs/RUNBOOK.md](docs/RUNBOOK.md).

## License

MIT
