# WS2 measurements

## Baseline: Next.js 16 via OpenNext, version bd42c16d (before WS2), 600 requests at 30 rps

Load test summary: 600 requests, 104 non-2xx/3xx (503 from stats/activity/health before the hub, 404 /orders), 0 x 1102 in this run.
Account plan: workers/subscriptions = [] (Workers Free).

CPU per request (wrangler tail, sampled):

| route | n | outcome≠ok (1102) | CPU p50 ms | CPU p99 ms | CPU max ms |
|---|---:|---:|---:|---:|---:|
| GET /split/1 | 3 | 0 | 266 | 406 | 406 |
| GET /terms | 2 | 0 | 345 | 345 | 345 |
| GET /login | 4 | 0 | 294 | 303 | 303 |
| GET /dashboard | 2 | 0 | 291 | 291 | 291 |
| GET /api/coins | 5 | 0 | 8 | 269 | 269 |
| GET / | 3 | 0 | 219 | 265 | 265 |
| GET /api/gas | 2 | 0 | 261 | 261 | 261 |
| GET /pay/friend.ai | 2 | 0 | 254 | 254 | 254 |
| GET /agents | 3 | 0 | 18 | 238 | 238 |
| GET /api/health | 3 | 0 | 222 | 226 | 226 |
| GET /orders | 3 | 0 | 23 | 222 | 222 |
| GET /escrow/1 | 2 | 0 | 221 | 221 | 221 |
| GET /profile | 2 | 0 | 217 | 217 | 217 |
| GET /privacy | 2 | 0 | 197 | 197 | 197 |
| GET /api/auth/session | 4 | 0 | 190 | 195 | 195 |
| GET /receipt | 1 | 0 | 188 | 188 | 188 |
| GET /api/quote | 2 | 0 | 170 | 170 | 170 |
| GET /api/config | 4 | 0 | 15 | 106 | 106 |
| GET /start | 1 | 0 | 44 | 44 | 44 |
| GET /sponsor | 2 | 0 | 35 | 35 | 35 |
| GET /api/stats | 1 | 0 | 13 | 13 | 13 |
| GET /api/siwe-nonce | 2 | 0 | 9 | 9 | 9 |
| **all Worker invocations** | 55 | 0 | 106 | 406 | 406 |

## Database probe (one read per request, 40 requests each, wrangler tail)

| probe | n | CPU p50 ms | CPU p99 ms | upload |
|---|---:|---:|---:|---:|
| MongoDB driver 7.9, client per request (same as lib/mongodb.ts) | 39 |  13 | 21  | 1757 KiB |
| D1 SELECT count(*) | 39 |  0 | 1  | 0.24 KiB |

Decision: MongoDB p99 21 ms > 8 ms budget on its own, so app data moves to D1. MongoDB stays untouched as a backup.

## After WS2: static pages + Hono API Worker + D1 (version 24a89031, deployed 2026-12-02)

Worker bundle: 486.99 KiB raw / **149.61 KiB gzip** (limit 3 MB; target < 1 MB). Pages: 99 static files in out/.

### Load test, production, 600 requests at 30 rps for 20 s, 28 routes (every page + every GET API route)

| run | requests | non-2xx/3xx | error 1102 |
|---|---:|---:|---:|
| cold (right after deploy) | 600 | **0** | **0** |
| warm (45 s later) | 600 | **0** | **0** |

Per-route status and latency: load-ws2-cold.json, load-ws2-warm.json. (/api/resolve/<name> is not in the list: before
launch no name exists, so its correct answer is 404.)

### CPU per Worker invocation, all invocations (Cloudflare GraphQL workersInvocationsAdaptive, last 12 min)

| version | invocations | errors | CPU p50 | CPU p90 | CPU p99 | CPU p99.9 |
|---|---:|---:|---:|---:|---:|---:|
| 24a89031 (WS2) | 720 | 0 | 0.42 ms | 0.77 ms | **3.51 ms** | 30.1 ms (1 request: isolate start) |
| bd42c16d (before) | sample | 0 | 216.9 ms | | | |

Static page requests (/, /dashboard, /login…) never reach the Worker: they are served by Workers Static Assets.

### CPU per route (wrangler tail, sampled: 55 events during the two runs)

| route | n | outcome≠ok (1102) | CPU p50 ms | CPU p99 ms | CPU max ms |
|---|---:|---:|---:|---:|---:|
| GET /api/health | 3 | 0 | 1 | 3 | 3 |
| GET /api/activity | 2 | 0 | 1 | 1 | 1 |
| GET /api/config | 4 | 0 | 0 | 0 | 0 |
| GET /api/stats | 4 | 0 | 0 | 0 | 0 |
| GET /api/auth/session | 3 | 0 | 0 | 0 | 0 |
| GET /api/auth/nonce | 3 | 0 | 0 | 0 | 0 |
| GET /escrow/1 | 4 | 0 | 0 | 0 | 0 |
| GET /order/G1 | 2 | 0 | 0 | 0 | 0 |
| GET /api/siwe-nonce | 2 | 0 | 0 | 0 | 0 |
| GET /pay/friend.ai | 16 | 0 | 0 | 0 | 0 |
| GET /split/1 | 2 | 0 | 0 | 0 | 0 |
| GET /api/coins | 2 | 0 | 0 | 0 | 0 |
| GET /api/quote | 3 | 0 | 0 | 0 | 0 |
| GET /api/testers | 3 | 0 | 0 | 0 | 0 |
| GET /api/upi/payee/friend.ai | 2 | 0 | 0 | 0 | 0 |
| **all Worker invocations** | 55 | 0 | 0 | 3 | 3 |

Workers Logs per-route query: the wrangler OAuth token has no observability read scope (HTTP 403), so the per-route
table comes from the tail sample and the all-invocation numbers from GraphQL.
