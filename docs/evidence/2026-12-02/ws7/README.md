# WS7: proof on production (2026-12-02)

Live: https://anchorium-pulse.anchorium-pulse-web.workers.dev · Worker version **047338d5-475b-4184-8e21-e36927fb384e**
(commit 07f5a1c, all workstream PRs merged) · Cloudflare **Workers Free** (no subscriptions).
Rollback: `cd web && npx wrangler rollback 24a89031-1e2c-4eb4-979c-931ebd74d9c3`

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Load test, 600 requests at 30 rps, 33 routes (every page + every GET API route), cold and warm | **0 non-2xx/3xx, 0 × 1102** in both runs | load-cold.json, load-warm.json |
| 2 | CPU per request | All 406 Worker invocations (GraphQL): **p50 0.48 ms · p90 1.32 ms · p99 4.15 ms** · p99.9 14.7 ms (one invocation, isolate start). Per route (tail sample, below): every route p99 ≤ 2 ms, cron 5 ms | below |
| 3 | 16 pages × desktop (1440) and phone (390), signed in and signed out | **64 page loads, 0 console errors, 0 failed requests, 0 sideways scroll** | crawl-signed-in.json, crawl-signed-out.json, screens/ |
| 4 | Wallet sign-in (throwaway wallet), Google and GitHub redirect + callback | **13/13**; both providers show their sign-in page for our client IDs and callback URLs; the test sign-ins were deleted (users table: 1 GitHub + 1 Google, the two real users) | test-auth.txt |
| 5 | /api/health | ok: rpc ok, db (D1) ok; only NEXT_PUBLIC_HUB_ADDRESS / NEXT_PUBLIC_DEPLOY_BLOCK missing (launch) | curl /api/health |
| 6 | What production serves (50 files, 2 MB: pages, every chunk, SKILL.md) | **0 matches** for chai.ai, priya, Rohan, AP-4821, Prompt Pack, anvil, USDC, SOL, NEAR, BTC, Demo Shop, faucet, coming soon, mongodb+srv, GOCSPX; "vercel": 0 files | scripts/check-live.mjs |
| 7 | gitleaks: full history (all branches) + tracked files; GitHub secret-scanning alerts | **0 / 0 / 0** | ws1/scan.md |
| 8 | Every flow on a mainnet fork through the real UI | **23/23**, 0 console errors | ../../fork/README.md |
| 9 | Compare with the reference | layout matches; differences listed below | compare-desktop.png, compare-mobile.png |

Worker size: 507 KiB raw / **155.5 KiB gzip** (limit 3 MB).

## CPU per route (wrangler tail sample during the runs)

| route | n | outcome≠ok (1102) | CPU p50 ms | CPU p99 ms | CPU max ms |
|---|---:|---:|---:|---:|---:|
| cron * * * * * | 2 | 0 | 5 | 5 | 5 |
| GET /pay/friend.ai | 13 | 0 | 0 | 2 | 2 |
| GET /api/health | 1 | 0 | 1 | 1 | 1 |
| GET /api/receipt/data | 3 | 0 | 0 | 1 | 1 |
| GET /api/orders/GABCDEFG | 3 | 0 | 0 | 1 | 1 |
| GET /api/sponsor/open-count | 4 | 0 | 0 | 1 | 1 |
| GET /api/quote | 2 | 0 | 1 | 1 | 1 |
| GET /api/config | 3 | 0 | 0 | 0 | 0 |
| GET /split/1 | 4 | 0 | 0 | 0 | 0 |
| GET /api/stats | 3 | 0 | 0 | 0 | 0 |
| GET /api/activity | 3 | 0 | 0 | 0 | 0 |
| GET /api/auth/session | 2 | 0 | 0 | 0 | 0 |
| GET /api/auth/nonce | 1 | 0 | 0 | 0 | 0 |
| GET /escrow/1 | 2 | 0 | 0 | 0 | 0 |
| GET /order/GABCDEFG | 2 | 0 | 0 | 0 | 0 |
| GET /l/abcdefghjk | 4 | 0 | 0 | 0 | 0 |
| GET /api/sponsor/desk | 2 | 0 | 0 | 0 | 0 |
| GET /api/testers | 1 | 0 | 0 | 0 | 0 |
| GET /api/coins | 3 | 0 | 0 | 0 | 0 |
| GET /api/gas | 1 | 0 | 0 | 0 | 0 |
| GET /api/links/abcdefghjk | 1 | 0 | 0 | 0 | 0 |
| **all Worker invocations** | 60 | 0 | 0 | 5 | 5 |

## Differences from the reference, on purpose

- An account line ("Hi, … · Signed in with …", Sign out) above the hero.
- BNB and USDT only (the reference showed seven coins and "Native").
- The live stats row is hidden until the contract is set (never "offline", never placeholder numbers).
- No "Local Anvil" pill, role switcher or Demo Shop: the Guest Checkout card leads to Request money (payment links),
  and "Contract and guides" lists Payment links instead of the Demo Shop.
- The contract row says "Payments open very soon" until launch; the composer button says "Payments open very soon".
- Example names use friend.ai (the reference used sample people).
