# Deploying Anchorium Pulse to Cloudflare

The whole web app (landing page, sign-in, dashboard and every `/api/*` route) runs as **one Cloudflare Worker**, built
from `web/` with [`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare). Static files are served from Workers
Static Assets. Data lives in your existing **MongoDB Atlas** cluster; nothing else is needed.

**Live:** <https://anchorium-pulse.anchorium-pulse-web.workers.dev> (Worker `anchorium-pulse`).

> Building on Windows: `npm run deploy` works without WSL. `open-next.config.ts` builds with webpack, because Turbopack's
> symlinked externals need Windows Developer Mode.

```
Browser ──▶ Worker "anchorium-pulse"  (Next.js 16 via OpenNext)
              ├─ /            landing page
              ├─ /login       wallet (SIWE) + Google + GitHub
              ├─ /dashboard   payments (needs a session)
              └─ /api/*       quotes, orders, receipts, stats, auth
                     │
                     ├─▶ MongoDB Atlas  (users, guest_orders)   MONGODB_URI secret
                     └─▶ BSC RPC        (reads only; users sign in their own wallet)
```

The Worker never holds funds or keys and never signs a transaction.

## One-time setup

From `web/`:

```bash
npm install
npx wrangler login                     # opens the browser; approve the Cloudflare permissions
```

### Secrets (set once, kept across deploys)

```bash
npx wrangler secret put MONGODB_URI    # paste your Atlas connection string when prompted
npx wrangler secret put AUTH_SECRET    # paste a random value: node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

All secrets at once, from the gitignored `dev.vars` (dotenv format) without printing them: build a temporary JSON file
**outside the repo**, run `npx wrangler secret bulk <file>`, then delete the file. `npx wrangler secret list` shows the
names. Production secrets: `MONGODB_URI`, `AUTH_SECRET`, `AUTH_TRUST_HOST`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`,
`AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`.

### Database indexes (idempotent)

```bash
cd web
node scripts/with-env.mjs ../dev.vars -- npm run db:setup     # touches only the anchorium_pulse* database
```

Re-run it any time; it never drops or changes data. Local dev with the same file: `npm run dev:vars`.

In Atlas → **Network Access**, allow `0.0.0.0/0`. Workers have no fixed egress IP, so an IP allowlist would block them.
Keep the database user's password strong, and give it access to the `anchorium_pulse` database only.

### Plain variables

These are in `web/wrangler.jsonc` under `vars`. Edit them there, or in the dashboard under **Workers → anchorium-pulse →
Settings → Variables**:

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_CHAIN_MODE` | `mainnet`, or `testnet` for a practice Worker (see docs/DEPLOY.md for the two-build setup) |
| `NEXT_PUBLIC_HUB_ADDRESS` | the deployed `AgentPayHub` address (until it is set, the dashboard shows "not configured") |
| `NEXT_PUBLIC_DEPLOY_BLOCK` | the hub's deploy block |
| `NEXT_PUBLIC_SITE_URL` | `https://anchorium-pulse.anchorium-pulse-web.workers.dev` (already set) |
| `MONGODB_DB_NAME` | `anchorium_pulse` |

### Sign-in providers: wallet, Google and GitHub

Wallet sign-in needs no setup. Google and GitHub each show up on `/login` as soon as both of their secrets are set; an
unconfigured provider is simply not shown.

| Provider | Where to create the client | Callback URL to register | Secrets |
| --- | --- | --- | --- |
| Google | Google Cloud Console → Google Auth Platform → Clients → Web application | `https://anchorium-pulse.anchorium-pulse-web.workers.dev/api/auth/callback/google` | `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` |
| GitHub | GitHub → Settings → Developer settings → OAuth Apps | `https://anchorium-pulse.anchorium-pulse-web.workers.dev/api/auth/callback/github` | `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET` |

For local dev, also register `http://localhost:3000/api/auth/callback/google` with Google. A GitHub OAuth app allows only
one callback URL, so use a second GitHub app for localhost.

**Google consent screen (Branding):** app home page `https://anchorium-pulse.anchorium-pulse-web.workers.dev`, privacy
policy `…/privacy`, terms of service `…/terms`, authorised domain `anchorium-pulse-web.workers.dev`. While the app is in
*Testing*, only listed test users can sign in. Use **Publish app** to open it to everyone (basic scopes `openid email
profile` need no Google review).

Upload all secrets in one go from a dotenv file without printing them (see "Secrets" above), or one at a time:

```bash
npx wrangler secret put AUTH_GOOGLE_ID
npx wrangler secret put AUTH_GOOGLE_SECRET
npx wrangler secret put AUTH_GITHUB_ID
npx wrangler secret put AUTH_GITHUB_SECRET
```

Wallet sign-in (Brave Wallet, MetaMask, Binance Wallet, Trust, Rabby and any EIP-6963 wallet) needs no setup.

## Deploy

```bash
cd web
npm run deploy          # scripts/cf-deploy.mjs: mainnet build + bundle check + deploy
```

`npm run deploy` copies the `NEXT_PUBLIC_*` vars from `wrangler.jsonc` into the build, because Next.js inlines them at
build time. Without that the Worker would serve a *local* bundle (Demo Shop, sample names, guest checkout open) while its
runtime says mainnet. It then runs `scripts/check-prod-bundle.mjs`, removes the `.env.local` values OpenNext copies into
the Worker (the real values are Worker secrets), and deploys. `npm run deploy -- staging` does the same for the staging env.

A mainnet build no longer needs the hub address: until `NEXT_PUBLIC_HUB_ADDRESS` and `NEXT_PUBLIC_DEPLOY_BLOCK` are set in
`wrangler.jsonc`, the site shows "Payments open very soon" and every payment control stays off. Set both, then redeploy.

Preview the production build locally on the Workers runtime first with `npm run cf:preview`. Local secrets come from
`web/.dev.vars`, which is gitignored.

## Smart contract

The app reads the hub address from `NEXT_PUBLIC_HUB_ADDRESS`. The contract is deployed by a human with a Foundry keystore
(see `contracts/README.md`). The app never handles a deployer key.

## Rollback

```bash
npx wrangler deployments list
npx wrangler rollback <version-id>
```
