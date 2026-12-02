# Deploy Anchorium Pulse

Anchorium Pulse runs on **Cloudflare Workers only**. The whole web app (landing page, sign-in, dashboard and every
`/api/*` route) is **one Worker**, built from `web/` with [`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare).
Static files are served from Workers Static Assets. Data lives in **MongoDB Atlas**. Nothing else is needed.

| | |
| --- | --- |
| Live app | <https://anchorium-pulse.anchorium-pulse-web.workers.dev> |
| Worker | `anchorium-pulse` (workers.dev subdomain `anchorium-pulse-web`) |
| Config | `web/wrangler.jsonc` (plain vars) + Worker secrets |
| Deploy | `cd web && npm run deploy` |

This is the only hosting. The previous host was retired on 2026-12-02 and its old URL redirects here.

```
Browser ──▶ Worker "anchorium-pulse"  (Next.js 16 via OpenNext)
              ├─ /            landing page
              ├─ /login       wallet (SIWE) + Google + GitHub
              ├─ /dashboard   payments (needs a session)
              └─ /api/*       quotes, receipts, stats, auth, health
                     │
                     ├─▶ MongoDB Atlas  (users, index, feedback, rate limits)   MONGODB_URI secret
                     └─▶ BSC RPC        (reads only; users sign in their own wallet)
```

The Worker never holds funds or keys and never signs a transaction. **Rule for every command that signs with a team
wallet:** a human runs it, using a Foundry keystore (`--account deployer`). Never paste a private key into a terminal, a
file or a chat.

## 1. One-time setup

### Cloudflare login

```bash
cd web
npm ci
npx wrangler login         # opens the browser; approve on the account that owns the Worker
npx wrangler whoami        # must show that account before you deploy
```

If this machine is already logged in to a different Cloudflare account, keep that login and use a separate config
folder for this one: `XDG_CONFIG_HOME=/some/private/dir npx wrangler login`, then prefix every `wrangler`/`npm run
deploy` command with the same `XDG_CONFIG_HOME=…`.

### MongoDB Atlas

1. **Network Access** → add `0.0.0.0/0`. Workers have no fixed egress IP; the strong password plus TLS protect the
   cluster.
2. Use a database user with `readWrite` on the `anchorium_pulse` database only.
3. Create the indexes (idempotent, never drops or changes data):
   ```bash
   node scripts/with-env.mjs ../dev.vars -- npm run db:setup
   ```

### Secrets (set once, kept across deploys)

```bash
npx wrangler secret put MONGODB_URI       # paste the Atlas connection string when prompted
npx wrangler secret put AUTH_SECRET       # node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
npx wrangler secret put AUTH_TRUST_HOST   # true
npx wrangler secret put TEAM_WALLETS      # optional: team addresses, comma-separated, excluded from user counts
npx wrangler secret list                  # names only
```

To upload many at once from a gitignored dotenv file without printing them: build a temporary JSON file **outside the
repo**, run `npx wrangler secret bulk <file>`, then delete the file.

### Plain variables

In `web/wrangler.jsonc` under `vars` (edit there and redeploy; `npm run deploy` also feeds the `NEXT_PUBLIC_*` ones into
the build, because Next.js inlines them):

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_CHAIN_MODE` | `mainnet` (the `staging` env uses `testnet`) |
| `NEXT_PUBLIC_SITE_URL` | `https://anchorium-pulse.anchorium-pulse-web.workers.dev`: share links, receipts, CORS, sign-in domain |
| `NEXT_PUBLIC_HUB_ADDRESS` | the deployed `AgentPayHub` address (see §3) |
| `NEXT_PUBLIC_DEPLOY_BLOCK` | the hub's deploy block (see §3) |
| `NEXT_PUBLIC_USDT_ADDRESS` | official BSC USDT |
| `NEXT_PUBLIC_RPC_URL` | primary BSC RPC; public fallbacks are always added |
| `NEXT_PUBLIC_SOFT_CAP_INR` | soft warning cap per payment |
| `ONRAMP_PROVIDER` | empty (hidden) |
| `MONGODB_DB_NAME` | `anchorium_pulse` |
| `APP_ENV` | `production` (reported by `/api/health`) |

### Sign-in providers: wallet, Google and GitHub

Wallet sign-in (Brave Wallet, MetaMask, Binance Wallet, Trust, Rabby and any EIP-6963 wallet) needs no setup. Google and
GitHub each appear on `/login` as soon as both of their secrets are set.

| Provider | Where to create the client | Callback URL to register | Secrets |
| --- | --- | --- | --- |
| Google | Google Cloud Console → Google Auth Platform → Clients → Web application | `https://anchorium-pulse.anchorium-pulse-web.workers.dev/api/auth/callback/google` | `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` |
| GitHub | GitHub → Settings → Developer settings → OAuth Apps | `https://anchorium-pulse.anchorium-pulse-web.workers.dev/api/auth/callback/github` | `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET` |

Google consent screen (Branding): home page `https://anchorium-pulse.anchorium-pulse-web.workers.dev`, privacy policy
`…/privacy`, terms `…/terms`, authorised domain `anchorium-pulse-web.workers.dev`. While the app is in *Testing*, only
listed test users can sign in; **Publish app** opens it to everyone (basic scopes need no review). For local dev also
register `http://localhost:3000/api/auth/callback/google`; a GitHub OAuth app allows one callback URL, so use a second
GitHub app for localhost.

## 2. Deploy

```bash
cd web
npm run deploy             # production Worker
npm run deploy -- staging  # the testnet "staging" Worker in wrangler.jsonc
```

`npm run deploy` (`scripts/cf-deploy.mjs`):
1. copies the `NEXT_PUBLIC_*` vars from `wrangler.jsonc` into the build and stamps the git SHA (`APP_COMMIT`);
2. builds with OpenNext;
3. on mainnet, runs `scripts/check-prod-bundle.mjs`, which fails on sample names, mock contracts, testnet code, URLs of
   the retired host, or credentials in the output;
4. empties the copy of `.env.local` OpenNext puts in the Worker (the real values are Worker secrets);
5. deploys and prints the **version ID**. Write it down for rollback.

A mainnet build also swaps the local/staging-only Guest Checkout modules (demo shop, sample catalog, sponsor desk,
order tracker) for empty stand-ins from `web/src/mainnet-stubs/`, and compiles out every local-chain branch and the
coins mainnet doesn't settle (it ships BNB and USDT only). To drop code from mainnet, test
`process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet"` **in the module that uses it**: an imported constant is not folded
across modules, so its dead branch would still ship. The bundle check enforces the result.

Building without step 1 would ship a *local* bundle (Demo Shop, sample names, guest checkout open) while the runtime says
mainnet, so always deploy with `npm run deploy`, never with a bare `opennextjs-cloudflare deploy`.

Preview the production build on the Workers runtime locally with `npm run cf:preview` (local secrets come from
`web/.dev.vars`, gitignored).

After a deploy:

```bash
curl -s https://anchorium-pulse.anchorium-pulse-web.workers.dev/api/health | jq '{ok, commit, env, mode, chainId, hubDeployed, rpc, db, missingConfig}'
```

### Scheduled jobs

There are none. The event indexer catches up on demand inside the API routes (`/api/activity`, `/api/stats`,
`/api/health`), and an external uptime monitor on `/api/health` every 5 minutes keeps it fresh (§5). If a schedule is
ever needed, add a Cloudflare Cron Trigger (`triggers.crons` in `wrangler.jsonc`), which is free.

### Logs and rollback

```bash
npx wrangler tail                       # live logs; every API route logs a short tag like [api/quote]
npx wrangler deployments list           # recent versions
npx wrangler rollback <version-id>      # instant rollback to an earlier version
```

## 3. The contract address (turns payments on)

A mainnet build works without the hub: the site shows "Payments open very soon" and every payment control stays off.
Once the contract is deployed, set `NEXT_PUBLIC_HUB_ADDRESS` and `NEXT_PUBLIC_DEPLOY_BLOCK` in `wrangler.jsonc` from
`contracts/deployments/56.json` and run `npm run deploy`.

### Foundry setup (a human, once)

```bash
curl -L https://foundry.paradigm.xyz | bash && foundryup
cast wallet import deployer --interactive   # prompts for the key and a password; nothing is echoed or saved in plain text
cast wallet address --account deployer      # fund this address: ~0.01 BNB on mainnet, test BNB on testnet
cp contracts/.env.example contracts/.env    # set ETHERSCAN_API_KEY (Etherscan V2 key, works for 56 and 97)
```

Test BNB comes from the official faucet: https://www.bnbchain.org/en/testnet-faucet

### Testnet (97), for the staging Worker

```bash
cd contracts
set -a; source .env; set +a
export TESTNET_MINT_TO=0xYourWallet1,0xYourWallet2 TESTNET_MINT_HANDLES=teamone,teamtwo   # optional mock Agent IDs
forge script script/Deploy.s.sol --rpc-url bsc_testnet --account deployer --broadcast --verify
./script/record-deployment.sh 97            # writes deployTxHash + deployBlock into deployments/97.json
```

Put `AgentPayHub`, `deployBlock`, `agentId` and `usdt` from `deployments/97.json` into the `staging` vars, then
`npm run deploy -- staging`.

### Mainnet (56): ask the team lead first

```bash
cd contracts
set -a; source .env; set +a
forge test                                  # all must pass
forge script script/Deploy.s.sol --rpc-url bsc --account deployer            # dry run: read the printed addresses
forge script script/Deploy.s.sol --rpc-url bsc --account deployer --broadcast --verify
./script/record-deployment.sh 56
git add deployments/56.json abi/AgentPayHub.json && git commit -m "chore: record mainnet deployment"
```

The constructor allowlists BNB and USDT. If `--verify` fails during the script, verify afterwards:

```bash
forge verify-contract <HUB> src/AgentPayHub.sol:AgentPayHub --chain 56 --watch \
  --constructor-args $(cast abi-encode "constructor(address,address,address,uint256)" \
  0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F 0x55d398326f99059fF775485246999027B3197955 0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE 900)
```

## 4. CI

`.github/workflows/web.yml` runs on every push and PR touching `web/`: typecheck, unit tests, a mainnet build with
placeholder (non-secret) values, and the bundle check. Deploys are manual (`npm run deploy`). An automatic deploy on
merge would need a `CLOUDFLARE_API_TOKEN` GitHub secret (Workers Scripts: Edit) created by an account owner.

## 5. Uptime monitor

Create a free UptimeRobot (or Better Stack) HTTP monitor on `https://anchorium-pulse.anchorium-pulse-web.workers.dev/api/health`,
every 5 minutes, alerting when the response is not 200. Each ping also advances the event indexer. Until the contract is
set, `/api/health` returns 503 with `missingConfig: ["NEXT_PUBLIC_HUB_ADDRESS", "NEXT_PUBLIC_DEPLOY_BLOCK"]`, which is
expected.

## 6. Smoke test (team wallets, a human signs, results go in the README)

On mainnet, with team Agent IDs, do each of these once: activate profile; ₹10 payment in BNB; ₹10 in USDT; a 2-person
split with both shares paid; a tiny escrow created and then released. Paste every tx hash into the README's "Smoke
test" table. Put the team wallets in `TEAM_WALLETS` **before** the smoke test, so they never count as users.

## Clean-clone check

`git clone` → `cd web && npm ci` → `npm run build` passes with no `.env` (the build uses local mode). In local mode, the
README's two-terminal Anvil flow is the documented path.
