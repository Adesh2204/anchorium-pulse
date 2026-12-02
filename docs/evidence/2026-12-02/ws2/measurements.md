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
