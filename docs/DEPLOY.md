# Deploy Anchorium Pulse from zero

There are two Vercel projects built from the same repo and the same code:

| Project | Chain | Purpose | `NEXT_PUBLIC_CHAIN_MODE` | `MONGODB_DB_NAME` |
|---|---|---|---|---|
| `anchorium-pulse` | BNB Smart Chain 56 | Live app (real money) | `mainnet` | `anchorium_pulse_mainnet` |
| `anchorium-pulse-practice` | BSC testnet 97 | Practice mode | `testnet` | `anchorium_pulse_testnet` |

The backend is the app's own API routes (`web/src/app/api`), which run as Vercel serverless functions. MongoDB Atlas
(the free M0 tier is enough) stores the event index, funnel events, feedback, the testers wall and rate limits. The
backend never holds funds and never signs transactions: every transaction is signed in the user's own wallet.

**Rule for every command that signs with a team wallet:** a human runs it, using a Foundry keystore
(`--account deployer`). Never paste a private key into a terminal, a file or a chat.

## 0. One-time setup (a human, about 10 minutes)

```bash
# Foundry (if `forge --version` fails)
curl -L https://foundry.paradigm.xyz | bash && foundryup

# Import the deployer key into an encrypted keystore. It prompts for the key and a password; nothing is echoed or saved in plain text.
cast wallet import deployer --interactive
cast wallet address --account deployer        # fund this address: ~0.01 BNB on mainnet, test BNB on testnet

# BscScan verification key (Etherscan V2 multichain key, works for 56 and 97)
cp contracts/.env.example contracts/.env     # set ETHERSCAN_API_KEY, keep the RPC defaults
```

Test BNB comes from the official faucet: https://www.bnbchain.org/en/testnet-faucet

## 1. Deploy the contract to testnet (97)

```bash
cd contracts
set -a; source .env; set +a
# Optional: mint mock Agent IDs to team wallets for the smoke test
export TESTNET_MINT_TO=0xYourWallet1,0xYourWallet2 TESTNET_MINT_HANDLES=teamone,teamtwo
forge script script/Deploy.s.sol --rpc-url bsc_testnet --account deployer --broadcast --verify
./script/record-deployment.sh 97            # writes deployTxHash + deployBlock into deployments/97.json
cat deployments/97.json                     # AgentPayHub, agentId (MockAgentID), usdt (test USD), deployBlock
```

The mock Agent ID's `mint` is permissionless, so the app's "Mint a practice Agent ID" button works for anyone.

## 2. Deploy the contract to mainnet (56): ask the team lead first

```bash
cd contracts
set -a; source .env; set +a
forge test                                  # 89/89 must pass
forge script script/Deploy.s.sol --rpc-url bsc --account deployer            # dry run: read the printed addresses
forge script script/Deploy.s.sol --rpc-url bsc --account deployer --broadcast --verify
./script/record-deployment.sh 56
git add deployments/56.json abi/AgentPayHub.json && git commit -m "chore: record mainnet deployment"
```

The constructor allowlists Native and USDT. The other coins (USDC, BTC, SOL, NEAR, ETH) show "Quote Ready" until the
owner enables each one. Enabling is optional, and each call is one transaction signed by a human:

```bash
cast send <HUB> "setTokenAllowed(address,bool)" 0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d true --rpc-url bsc --account deployer   # USDC
```

If `--verify` fails during the script, verify afterwards:

```bash
forge verify-contract <HUB> src/AgentPayHub.sol:AgentPayHub --chain 56 --watch \
  --constructor-args $(cast abi-encode "constructor(address,address,address,uint256)" \
  0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F 0x55d398326f99059fF775485246999027B3197955 0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE 900)
```

## 3. MongoDB Atlas

1. In the existing Atlas project, go to **Network Access** and add `0.0.0.0/0`. Vercel serverless functions have no fixed IP, and the strong password plus TLS protect the cluster.
2. Use the existing database user, or create a new one with `readWrite` on `anchorium_pulse_mainnet` and `anchorium_pulse_testnet`.
3. Copy the connection string. It goes **only** into the Vercel dashboard, as `MONGODB_URI`.

The app creates its indexes on first use. No manual SQL or migrations are needed.

## 4. Vercel (one project per chain)

```bash
npm i -g vercel && vercel login             # a human logs in once
cd web
vercel link --project anchorium-pulse       # creates or links the live project (root directory: web)
```

In the Vercel dashboard, open **Settings → General**:
- Root Directory `web`, Framework Next.js, Node 20 or newer.
- Production Branch `main`. Every pull request gets a preview URL automatically.

In **Settings → Environment Variables** (Production and Preview), set the values from `web/.env.example`:

| Variable | Live (56) | Practice (97) |
|---|---|---|
| `NEXT_PUBLIC_CHAIN_MODE` | `mainnet` | `testnet` |
| `NEXT_PUBLIC_HUB_ADDRESS` | `deployments/56.json` → `AgentPayHub` | `deployments/97.json` → `AgentPayHub` |
| `NEXT_PUBLIC_DEPLOY_BLOCK` | `deployBlock` | `deployBlock` |
| `NEXT_PUBLIC_AGENT_ID_ADDRESS` | (leave empty) | `agentId` |
| `NEXT_PUBLIC_USDT_ADDRESS` | (leave empty) | `usdt` |
| `NEXT_PUBLIC_SITE_URL` | `https://anchorium-pulse.vercel.app` | `https://anchorium-pulse-practice.vercel.app` |
| `NEXT_PUBLIC_PRACTICE_URL` | practice URL | practice URL |
| `NEXT_PUBLIC_LIVE_URL` | live URL | live URL |
| `MONGODB_URI` | Atlas string | Atlas string |
| `MONGODB_DB_NAME` | `anchorium_pulse_mainnet` | `anchorium_pulse_testnet` |
| `TEAM_WALLETS` | team addresses, comma-separated | same |

Then deploy:

```bash
vercel --prod                               # or push to main
curl -s https://anchorium-pulse.vercel.app/api/health | jq '{ok, mode, chainId, hubDeployed, rpc, indexer, missingConfig}'
```

If a deployed build lacks a required variable, the build fails with `[config] … is missing: …`. `/api/health` lists
the same names at runtime. Only names are shown, never values.

Repeat for the practice project (`vercel link --project anchorium-pulse-practice`) with the testnet values.

## 5. Uptime pinger (keeps the indexer fresh and the functions warm)

Create a free UptimeRobot (or Better Stack) HTTP monitor for each project:

- URL: `https://<domain>/api/health`, every 5 minutes, alert when the response is not 200.
- Each ping also advances the event indexer for up to 8 seconds.

## 6. Smoke test (team wallets, a human signs, results go in the README)

On mainnet, with team Agent IDs and the agent skill (see `/start`), do each of these once:
- activate profile;
- ₹10 instant payment in Native;
- ₹10 in USDT;
- a 2-person split bill, with both shares paid;
- a tiny escrow, created and then released.

Paste every tx hash into the README's "Smoke test" table. Add the team wallets to `TEAM_WALLETS` **before** the
smoke test, so they never count as users.

## Clean-clone check (2026-11-30)

`git clone` → `cd web && npm ci` → `npm run build` passes with no `.env` (the build uses local mode). In local mode,
the README's two-terminal Anvil flow is the documented path.
