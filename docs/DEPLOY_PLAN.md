# Deploy plan: Anchorium Pulse, live with real users

> **Hosting update (2026-12-02):** the app runs on Cloudflare Workers only; the previous host is retired. Current steps
> are in [DEPLOY.md](DEPLOY.md). This plan is kept as written on 1 Dec, with hosting references updated.

Written 2026-11-30 (IST) after the Step 0 audit. The hackathon closes 2026-12-09 08:00 UTC.

## Status (1 Dec 2026, 00:10 IST)

| Step | State |
|---|---|
| 1. Audit | ✅ This document |
| 2. Env + config + secret scan | ✅ Testnet mode (97); fallback RPCs; build fails on missing config; complete `.env.example`; `.gitleaks.toml`; no leaks |
| 3. Backend | ✅ `/api/health`, indexer (restart- and reorg-safe), resolve/reverse, activity, feedback, events, client errors, testers wall, rate limits, CORS; `npm run test:backend` 28/28 |
| 4. Testnet + hosting | ⏳ **Human:** run the testnet deploy (docs/DEPLOY.md §3), set the staging Worker vars. Rehearsed on a local testnet fork: deploy, activate, pay, split, escrow, browser practice mint all pass |
| 5. Journey polish | ✅ Agent ID claim screen (official steps), practice mint, chain switch, `/start`, `/agents`, `/escrow/[id]`, plain-English errors, gas in native + ₹ |
| 6. Growth features | ✅ First-party funnel, invite refs, feedback prompt, testers wall (team-approved), Split-a-chai, pay-link code + WhatsApp. Sentry: add when a DSN exists |
| 7. Quality gate → mainnet | ⏳ **Ask first.** Rehearsed on a local mainnet fork with two real Agent ID holders: activate, ₹10 Native, ₹10 USDT, split, escrow → release, trust +1 |
| 8. Launch kit | ✅ `launch/outreach.md`, `launch/plan.md`, `launch/testers.md` |
| 9. Docs | ✅ `docs/DEPLOY.md`, `docs/RUNBOOK.md`, README "Try it live" (URLs pending) |

## Official hackathon facts (checked, not guessed)

Source: [Binance announcement, 2026-11-18](https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf)

- The project must be deployed on BNB Chain, with source verified and open-sourced on BscScan, and must actively use Agent ID.
- **Pioneer award:** top 10 by on-chain metrics. Only Agent ID holders interacting with the contracts we submit count, and only during the submission period.
- **Innovation award:** the product must be live, with at least **30 Agent ID addresses** having interacted with the contract. Judging weights: Agent ID depth 30%, practicality 25%, completion 25%, innovation 20%.
- Binance may disqualify a project for "illegitimate mass account registration for interactions" or volume manipulation. That is a second reason, beyond our own rules, for: real users only, no rewards, team wallets excluded.
- **Submission form:** https://app.binance.com/uni-qr/user-survey/fb26d2bd25e04329b1ba77c7b3811d23 (one project per team).
- **Community Promotion pool:** 2,000 USDC shared by 20 winners. It requires an X post with **#BinanceWalletHackathon #AgenticWallet**, submitted at https://app.binance.com/uni-qr/user-survey/ff6832f8d2984af289068c9450a3c98c.
- **Naming rule:** names must not use "Binance" / "BNB" to impersonate the brand. Saying "works with Binance Wallet" or "on BNB Chain" as plain fact is fine.
- **Agent ID claim (official wording):** "Can only be claimed within the Binance App: Wallet > homepage banner > Agent ID". The user needs an Agentic Wallet first. There is no web claim URL, so the app links to no claim URL.

## The finding that shapes the launch: Agent IDs live on the Agentic Wallet

These facts come from the official [Agentic Wallet docs](https://web3.binance.com/en/dev-docs/products/agentic-wallet/ai-pro) and the [Binance skills hub](https://github.com/binance/binance-skills-hub/tree/main/skills/binance-web3/binance-agentic-wallet).

- **Who holds the ID:** the claim flow "deposits BNB into your Agentic Wallet address" and "sends the claim transaction from that wallet". The `.ai` name "resolves to this wallet's address".
- **What the wallet supports:** the Agentic Wallet (MPC, created in the Binance App) is used through AI Pro chat and the `baw` CLI. It signs arbitrary contract calls only in **Developer Mode**, via `baw contract-call preview` / `execute`. Personal-message signing and sign-in-with-Ethereum logins are not supported. The docs never describe connecting it to websites, WalletConnect or an injected provider.
- **Claim rules (official announcement, re-checked 2026-12-02):** "Can only be claimed within the Binance App: Wallet > homepage banner > Agent ID"; one per user, non-transferable. The announcement names no AI Pro or MPC Wallet requirement (an earlier note here said so; that was wrong). Source: https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf

**Consequence:** on mainnet, a real holder transacts **through their AI agent**, not with a website's "Connect wallet" button:
1. Install the Binance Agentic Wallet skill and our `anchorium-pulse` skill: `npx skills add Adesh2204/anchorium-pulse/skill/anchorium-pulse` (the repo is public).
2. Sign in with a QR code and pairing code, and turn on Developer Mode.
3. Say "Activate my Anchorium Pulse profile" or "Pay chai.ai ₹10".

The skill already encodes every hub call and previews each one before executing it.

The website's job on mainnet:
- a **"Use your Agentic Wallet"** lane: type your `.ai` name, see your status and the exact commands, and watch the result land on-chain, with no wallet connection;
- pay, split and escrow pages and receipts for sharing;
- landing, stats, `/start` and feedback.

The browser-wallet "Connect" flow stays for **practice mode on testnet** (mock Agent IDs, MetaMask or Trust Wallet) and for any browser wallet that does hold an Agent ID.

Check for the human team: before we invite testers, someone with an Agent ID should confirm in the Binance App whether the in-app Discover browser offers the Agentic Wallet as a connectable account. If it does, the Connect flow works on mainnet as well.

## What exists

| Part | State |
|---|---|
| `contracts/`: `AgentPayHub.sol` (Foundry) | 89/89 tests passing. **Not deployed on 97 or 56**; only Anvil 31337. `Deploy.s.sol` already handles 97 (MockAgentID + test USD + Chainlink testnet feed) and 56 (official Agent ID, USDT, feed). |
| `web/`: Next.js 16, frontend **and** backend (API routes under `src/app/api`) | Pages: `/`, `/pay/[name]`, `/split/[id]`, `/profile`, `/receipt`, `/checkout`, `/sponsor`, `/order/[id]`. Escrow create/release lives in forms; there is no `/escrow/[id]` page. |
| Database | MongoDB Atlas (`MONGODB_URI`) is used for Guest Checkout orders. A local JSON file is used when the URI is unset. |
| Modes | `NEXT_PUBLIC_CHAIN_MODE` = `local` (31337) or `mainnet` (56). **No testnet (97) mode yet.** |
| Activity feeds | Read with `getLogs` straight from the browser over the whole chain range. That breaks on mainnet once ranges grow past public RPC limits. **No backend indexer.** |
| AI skill / Developer Mode | `skill/anchorium-pulse` (offline calldata encoder for `baw contract-call`), a Dev Mode drawer and `contracts/docs/CONTRACT_INTERFACE.md`. |
| Ops | No `/health`, rate limiting, CORS policy, error monitoring, funnel analytics or feedback route. `web/.env.example` exists but is incomplete. |
| Secrets | `gitleaks` over all 10 commits: 2 hits, both false positives (Anvil's public test key #0 in `local-dev.sh`, and the USDT contract address in docs). `.env*` files are gitignored. Nothing leaked. |
| Hosting access | Cloudflare (`wrangler`), see docs/DEPLOY.md. `gh` **not logged in**. Remote is `github.com/Adesh2204/anchorium-pulse`, default branch `feat/anchorium-pulse`, no `main`. |

## Broken or missing for a stranger (fix list)

1. No testnet build. Practice mode needs a 97 deployment plus a `testnet` mode with a "Mint a practice Agent ID" button (the mock mint is permissionless) and the faucet link.
2. A wallet without an Agent ID gets a dead end ("doesn't hold an Agent ID"). It needs the official claim steps and an "I've claimed it, check again" button.
3. A wrong chain must offer a one-tap switch to BNB Smart Chain, including adding the chain to the wallet.
4. Activity, receipts and split progress depend on long-range browser `getLogs`. Move these to a server indexer.
5. Missing pages: `/start` (60-second guide), `/agents` (Developer Mode examples) and `/escrow/[id]` (timeline, release, cancel and refund).
6. Missing: invite attribution (`?ref=`), feedback after the first tx, an opt-in testers wall and a "Split a chai" one-tap bill.
7. Missing ops: `/api/health`, rate limits, input validation on new routes, CORS limited to our domains, error capture and funnel events.
8. The fresh-clone README path is checked in Step 2. Results are logged in `docs/DEPLOY.md`.

## Target architecture (boring, free tier)

The repo already has a working stack, so we keep it (§5 allows this) instead of adding Render and Postgres:

```
Phone / Binance Wallet in-app browser
        │  HTTPS
        ▼
Cloudflare Workers: Next.js app (pages + /api routes) via OpenNext
  · anchorium-pulse ............. mainnet 56   (production, `npm run deploy`)
  · anchorium-pulse-staging ..... testnet 97   (staging, same code, its own vars)
        │                      │
        ▼                      ▼
MongoDB Atlas (free M0)    BSC RPC: primary + fallbacks (viem fallback transport)
  · DB per mode: anchorium_pulse_mainnet / anchorium_pulse_testnet
  · collections: guest_orders, idx_events, idx_state, feedback, funnel, testers, rate_limits
```

- **Indexer:** an incremental catch-up indexer runs on the server.
  - **Trigger:** `/api/health` (pinged every 5 min by UptimeRobot) and the read routes.
  - **Where it reads:** `getLogs` in 5,000-block chunks from `deployBlock`.
  - **State:** the cursor lives in Mongo and survives restarts, and a lease lock stops runs overlapping.
  - **Reorgs:** it stays 15 blocks behind the head. Rows are upserted by `txHash:logIndex`, so a re-scan is idempotent.
  - **Why not a separate process:** no paid worker is needed, because a request can catch up in seconds at our volume.
- **No custody:** the server only reads, indexes, quotes and stores feedback. Every transaction is signed in the user's wallet, and no route takes or holds a key.
- **Team wallets** (`TEAM_WALLETS` env) are excluded from the user counts in `/api/stats`.
- **Monitoring:**
  - Error capture is first-party: `window.onerror` sends to `/api/client-errors`, stored in Mongo. Sentry is added when a DSN is provided (`NEXT_PUBLIC_SENTRY_DSN`).
  - Funnel events are first-party: `/api/events` stores wallet address + event only. PostHog is optional later.

## Environment variables (per Worker: `wrangler.jsonc` vars + secrets)

| Name | Mainnet | Practice | Notes |
|---|---|---|---|
| `NEXT_PUBLIC_CHAIN_MODE` | `mainnet` | `testnet` | Required |
| `NEXT_PUBLIC_HUB_ADDRESS` | deployed 56 hub | deployed 97 hub | Required |
| `NEXT_PUBLIC_DEPLOY_BLOCK` | deploy block | deploy block | Required (indexer start) |
| `NEXT_PUBLIC_AGENT_ID_ADDRESS` | default official | MockAgentID from 97 deploy | Required on 97 |
| `NEXT_PUBLIC_USDT_ADDRESS` | default official | test USD from 97 deploy | Required on 97 |
| `NEXT_PUBLIC_RPC_URL` | optional primary | optional primary | Public fallbacks are always added |
| `NEXT_PUBLIC_SITE_URL` | `https://<prod domain>` | `https://<practice domain>` | Share links, CORS |
| `NEXT_PUBLIC_PRACTICE_URL` / `NEXT_PUBLIC_LIVE_URL` | practice URL | live URL | Practice-mode toggle |
| `MONGODB_URI` | Atlas | Atlas | Worker secret only (`wrangler secret put`) |
| `MONGODB_DB_NAME` | `anchorium_pulse_mainnet` | `anchorium_pulse_testnet` | Keeps practice data out of the real stats |
| `TEAM_WALLETS` | our addresses, comma-separated | same | Excluded from stats |
| `CORS_ORIGINS` | extra allowed origins | same | `NEXT_PUBLIC_SITE_URL` is always allowed |
| `NEXT_PUBLIC_SENTRY_DSN` | optional | optional | |

## Order of work

| # | Step | Needs a human? |
|---|---|---|
| 1 | This audit | No |
| 2 | `.env.example`, config validation, gitleaks allowlist, testnet mode | No |
| 3 | Backend: `/api/health`, indexer, resolve/reverse, feedback, events, rate limits, CORS | No |
| 4 | Testnet deploy + hosting | **Yes:** run `forge script` (keystore `deployer`), `wrangler login`, `wrangler secret put MONGODB_URI` |
| 5 | Journey polish: claim screen, chain switch, `/start`, `/agents`, `/escrow/[id]`, error copy, gas in native + ₹ | No |
| 6 | Invite links, feedback prompt, testers wall, Split-a-chai, funnel events | No |
| 7 | Quality gate on testnet → **ask** → mainnet deploy + smoke test (a human signs) → switch production to 56 | **Yes** |
| 8 | `launch/` kit: outreach messages, plan, tester tracker | No |
| 9 | `docs/DEPLOY.md`, `docs/RUNBOOK.md`, README "Try it live" | No |
