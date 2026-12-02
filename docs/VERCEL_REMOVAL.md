# Vercel removal

Anchorium Pulse runs only on **Cloudflare Workers**: <https://anchorium-pulse.anchorium-pulse-web.workers.dev>
(Worker `anchorium-pulse`). How to deploy: [DEPLOY.md](DEPLOY.md).

## Hosting history

- **Until 2026-12-02:** a Vercel project `anchorium-pulse` (team `parth-shikarwars-projects`) served
  <https://anchorium-pulse.vercel.app>. It was connected to the fork `Parth-2004/anchorium-pulse`, deployed its
  `feat/anchorium-pulse` branch to Production with root directory `web/`, and ran in local mode (chain 31337, no env
  vars, sign-in broken for lack of `AUTH_SECRET`).
- **2026-12-02:** Vercel retired. Cloudflare is the only host. The old URL redirects every path with a `308` to the
  same path on Cloudflare (`web/vercel.json`, see below).

## How the facts were found (no Vercel login)

- Repo scan: `grep -rniI vercel` (excluding `node_modules`, `.git`, `.next`, `.open-next`), `package.json` and lockfiles.
- GitHub: neither repo has GitHub *deployments*; Vercel reported as commit **statuses** on the fork.
  `gh api repos/Parth-2004/anchorium-pulse/commits/<sha>/statuses` shows context `Vercel` on `a689427` and `ca97861`
  (both on `feat/anchorium-pulse`, the latest being the live build per `/api/health` → `commit: ca978616e87b`), and a
  preview (`Vercel Preview Comments`) on `ffbd692` (branch `mainnet-launch`). `Adesh2204/anchorium-pulse` has no Vercel
  statuses: Vercel was never connected to it.
- Root directory: the repo root has no `package.json`, so a Next.js build there would fail; the project's root
  directory is `web/`.

## Inventory

| Item | What it did | Replacement on Cloudflare |
| --- | --- | --- |
| `@vercel/*` packages, `vercel` CLI | none installed (`package.json`, `package-lock.json`) | nothing to remove |
| `vercel.json`, `.vercel/`, `.vercelignore`, `vercel.ts`, Vercel `api/` folders | none existed | `web/vercel.json` added **only** as the temporary redirect |
| Cron jobs | none (no `vercel.json`) | none needed. The indexer catches up on demand in `/api/health`, `/api/activity`, `/api/stats`; an external uptime ping on `/api/health` keeps it fresh. A Cloudflare Cron Trigger can be added later (free) |
| `@vercel/analytics`, `speed-insights` | not used | removed (n/a). Optional: Cloudflare Web Analytics, not added |
| `@vercel/og` | not used directly; `/api/receipt` uses `next/og` | `next/og` on Workers, fonts served as static files (unchanged) |
| KV / Blob / Edge Config / Postgres | not used | MongoDB Atlas (unchanged). No new Cloudflare resources |
| ISR: `export const revalidate = 300` on `/start` | would cache the page on Vercel's ISR cache | `/start` is now explicitly `force-dynamic` (the root layout already was), so no incremental cache is needed on Workers |
| `export const maxDuration` on `/api/health` (30), `/api/activity` (20) | Vercel function timeout | removed (ignored on Workers) |
| `VERCEL_GIT_COMMIT_SHA` in `/api/health` and `/api/client-errors` | deployed commit | `APP_COMMIT`, stamped at build by `npm run deploy` (`git rev-parse`), `GITHUB_SHA` in CI |
| `VERCEL_ENV` in `/api/health` | `env` field | `APP_ENV` var in `wrangler.jsonc` (`production` / `staging`) |
| `VERCEL_PROJECT_NAME` + `*.vercel.app` rule in the CORS allowlist (`web/src/proxy.ts`) | allowed Vercel preview origins to call `/api` | removed. Allowed: the site itself (`NEXT_PUBLIC_SITE_URL`), `CORS_ORIGINS`, and localhost in development only |
| `process.env.VERCEL` check in `web/next.config.ts` | required `MONGODB_URI` at build on Vercel | removed (`MONGODB_URI` is a Worker secret, checked at runtime by `/api/health`) |
| `VERCEL_URL`, `NEXT_PUBLIC_VERCEL_*`, `AUTH_URL`/`NEXTAUTH_URL` | not used | the one site URL setting is `NEXT_PUBLIC_SITE_URL` in `wrangler.jsonc` (already the Cloudflare URL). A separate `APP_URL` was not added, so there is one setting, not two to keep in sync |
| Hard-coded `*.vercel.app` URLs in code (metadataBase, robots, OG, share/QR/receipt links, sign-in domain check) | none: all derive from `NEXT_PUBLIC_SITE_URL` or the request host | n/a |
| `web/.env.example` comments | "On Vercel, set these per project…" | points to `wrangler.jsonc` vars and `wrangler secret put` |
| Code comments (`orderStore.ts`, `mongodb.ts`) | described Vercel serverless | describe Workers |
| `docs/DEPLOY.md` (Vercel guide) | two Vercel projects, `vercel link`, `vercel --prod` | rewritten as the single Cloudflare guide (setup, secrets, deploy, logs, rollback, contract step); `docs/DEPLOY_CLOUDFLARE.md` merged into it and deleted |
| `docs/RUNBOOK.md` | Vercel logs, Promote to Production, `vercel --prod` | `wrangler tail`, `wrangler rollback`, `npm run deploy` |
| `docs/DEPLOY_PLAN.md` | Vercel architecture and env table | Cloudflare Workers; note at the top |
| `docs/MAINNET_AUDIT.md` | cited Chainlink's feed directory on a `vercel.app` domain | cites Chainlink's docs page for the same feed |
| `README.md`, `launch/testers.md` | "on Vercel", "`TEAM_WALLETS` in Vercel" | Cloudflare Workers, Worker secret |
| CI (`.github/workflows/*`) | no Vercel steps; Vercel's checks were only on the fork | unchanged: typecheck, unit tests, mainnet build, bundle check. The bundle check now also fails on `.vercel.app` URLs and database credentials (not on `VERCEL_*` names: next-auth and Next.js read them internally, harmless on Workers) |
| Vercel production deploys from the fork | built the app on every push to the fork's `feat/anchorium-pulse` | Cloudflare deploys with `npm run deploy` |
| Preview URLs per PR | Vercel preview deployments | removed. Optional later: `wrangler versions upload` preview URLs |

## The temporary redirect

`web/vercel.json` turns any Vercel build of this code into a static no-op whose every path (including `/api/*` and
query strings) answers `308` to the same path on Cloudflare. It took effect when it was merged into the fork's
`feat/anchorium-pulse` (PR <https://github.com/Parth-2004/anchorium-pulse/pull/2>). It is the only file in the repo
meant for Vercel.

- **Cut Vercel off for good** (on GitHub, no Vercel login): the fork owner goes to GitHub → Settings → Applications →
  Installed GitHub Apps → Vercel → Configure → remove the repository (or uninstall). Vercel can't build again, and its
  last deployment keeps serving the redirect.
- **Delete `web/vercel.json`** after the Vercel project is deleted, or keep it so the old link keeps redirecting if
  anything ever rebuilds it.
