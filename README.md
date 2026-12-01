# Anchorium Pulse

**Pay any .ai name in rupees, safely.** Instant payments, escrow for jobs and split bills between verified Agent IDs, on
BNB Smart Chain.

## Try it live

| | |
|---|---|
| Live app on Cloudflare (landing, sign-in, dashboard) | <https://anchorium-pulse.anchorium-pulse-web.workers.dev> (contract address pending, so payments are off until the hub is deployed: see [docs/DEPLOY_CLOUDFLARE.md](docs/DEPLOY_CLOUDFLARE.md)) |
| Practice mode (testnet, no real money) | `<PRACTICE_URL>` |
| Contract on BscScan (verified) | `https://bscscan.com/address/<HUB_ADDRESS>#code` |
| Health | <https://anchorium-pulse.anchorium-pulse-web.workers.dev/api/health> |

**3 steps** (the full 60-second guide is at <https://anchorium-pulse.anchorium-pulse-web.workers.dev/start>):

1. **Get your free .ai Agent ID** in the Binance App: Wallet → the Agent ID banner. You need AI Pro and an MPC Wallet; the
   name is free and the network fee is under ₹1.
2. **Connect your AI agent:**
   ```bash
   npx skills add binance/binance-skills-hub/skills/binance-web3/binance-agentic-wallet
   npx skills add Adesh2204/anchorium-pulse/skill/anchorium-pulse
   ```
   Turn on Developer Mode in the Agentic Wallet settings.
3. **Tell your agent:** "Activate my Anchorium Pulse profile", then "Pay <friend>.ai ₹10" or "Split ₹40 for chai between
   4". Each step shows a preview and waits for your "yes".

No Agent ID yet? Practice mode works with any browser wallet, a free practice name and test coins.

> **Risk note:** hackathon project, not audited. Use small amounts (₹10–₹50). Anchorium Pulse never holds your money,
> never asks for a seed phrase or private key, and charges no fee.

### Mainnet smoke test (team wallets, a human signed each one)

| Action | Tx hash |
|---|---|
| Activate profile | _pending_ |
| ₹10 instant pay, Native | _pending_ |
| ₹10 instant pay, USDT (approve + pay) | _pending_ |
| 2-person split bill (create + 2 shares) | _pending_ |
| Tiny escrow: create → release | _pending_ |

Built for the **Binance Wallet × BNB Chain Agent ID Hackathon** (submissions close 9 Dec 2026, 08:00 UTC). It started
as our **Juspay hackathon** prototype (November 2026), which still runs end to end on a local chain for ₹0.

Anchorium Pulse makes the soulbound Agent ID a payment identity. Holders can send instant payments, lock funds in a
smart escrow that builds a soulbound trust score, and split bills. They can do it from a mobile-first web app, or an AI
agent can do it for them through the Agentic Wallet CLI (`baw`).

The whole stack runs on a local Anvil chain for **₹0**. Setting one environment variable points the same code at
BSC mainnet (chain ID 56).

> Zero protocol fee · No yield · No custody of keys · Profiles are strictly opt-in

## The pitch

**The problem.** AI agents are starting to buy and sell for people. But a payment to an agent's wallet has no verified
identity behind it, no protection if the other side doesn't deliver, and no way in for a customer who doesn't own a
crypto wallet.

**What Anchorium Pulse adds:**
- **A verified counterparty, every time.** Both sides hold a soulbound Agent ID. Handles and pay pages resolve only for
  wallets that opted in to a profile, and there is no public directory of wallets.
- **Escrow that builds reputation.** Funds wait in an on-chain escrow until the payer releases them, the payee cancels,
  or the deadline passes and the payer takes a refund. Each payer's first release to a payee adds +1 to the payee's
  soulbound trust score.
- **Guest Checkout for buyers without a wallet.** A verified peer sponsor pays the merchant through escrow, and the
  buyer settles with the sponsor off-chain. The merchant is paid on-chain, and Anchorium Pulse never touches fiat.
  Buyers shop three verified merchants or connect any crypto-only website (BitLaunch, Bitrefill and others) through a
  verified settlement relay. Before every order a Settlement Breakdown shows each line: the item, the sponsor's ₹5 or
  ₹10 convenience fee, ₹0 network fee for the buyer, ₹0 tax and a ₹0 protocol fee.
- **Seven settlement coins.** USDT, Native, USDC, BTC, SOL, NEAR and ETH all settle through the same audited hub, each
  enabled with its existing `setTokenAllowed`. Quotes use live prices.
- **A device check before every payment.** Touch ID (a WebAuthn platform passkey) or a 4-digit PIN confirms each
  payment on the device. It's a local check only: the wallet still signs, and no key or seed phrase is ever asked for.
- **People and agents on the same rails.** The web app and the AI agent skill build byte-identical transactions. The
  agent always shows a preview and waits for a human "yes" before it executes.
- **Receipts anyone can check.** Instant payments, escrow releases, split shares and guest orders each get a shareable
  PNG receipt, verified against the contract's events.

**Live demo (about 3 minutes, on local Anvil):**
1. Start the stack with the two [Quickstart](#quickstart-local-anvil-0) commands and open
   <http://localhost:3000/checkout>.
2. As **Guest Rohan**, pick the ₹850 AI Prompt Engineering Pack and tap **No Crypto Wallet? Pay via Verified Peer
   Sponsor**. The **Settlement breakdown** shows ₹850 + ₹10 sponsor convenience fee = ₹860 and a ₹0 protocol fee. Tap
   **Confirm with Touch ID / PIN** and use Touch ID or the local demo PIN **1234**. You land on his private order page.
3. **Switch Local Anvil Role → Sponsor priya.ai.** On `/sponsor` the order shows **Your Convenience Tip: +₹10**. Tap
   **Accept & Lock Escrow**, confirm with Touch ID or the PIN, then confirm each step (approve, lock, sign).
4. **Switch back to Guest Rohan** and open the order under **Your orders on this device**. It now shows **On-Chain
   Escrow Verified**. Tap **I've Sent ₹860 — Notify Sponsor**.
5. **Switch to Sponsor priya.ai**, tap **Confirm Receipt & Release Escrow** and confirm with Touch ID or the PIN.
   Rohan's order completes with an unlock code, and chai.ai receives the 10 USDT. On priya's first release to chai.ai,
   the trust score on `/pay/chai.ai` goes up by 1.

To show the other coins and an outside store, open **Connect Any Crypto Website** on `/checkout`, pick **BitLaunch**,
choose **BTC** and pay the same way: the sponsor locks the exact BTC amount for the relay cloudnode.ai.

## Architecture

```
            ┌──────────────────────────────┐          ┌──────────────────────────────────┐
  People ──▶│ web/   Next.js app           │          │ skill/anchorium-pulse/           │◀── AI agents
            │  Instant Pay · Escrow · Split│          │  SKILL.md  (5-step confirm flow) │
            │  Guest Checkout: /checkout   │◀─────────│  encode.mjs → baw preview cmds   │
            │   /sponsor · /order/[id]     │  quotes  └────────────────┬─────────────────┘
            │  /profile · /pay · /split    │                           │ baw contract-call
            │  /api/quote   /api/orders    │                           │ preview → "yes" → execute
            │  /api/stats   /api/receipt   │                           │
            └──────────────┬───────────────┘                           │
                           │ the user's own browser wallet signs       │
                           ▼                                           ▼
            ┌──────────────────────────────────────────────────────────────────────────┐
            │ contracts/  AgentPayHub.sol: Agent ID gate · opt-in profiles + trust     │
            │ score · instant pay · escrow · split bills · native/USD price feed       │
            └──────────────────────────────────────────────────────────────────────────┘
```

| Part | Path | Stack | Role |
| --- | --- | --- | --- |
| Contract | [`contracts/`](contracts/) | Solidity 0.8.24, Foundry, OpenZeppelin v5 | The only place funds move. No proxy, no fees, no owner access to funds. 89 tests. |
| Web app + API | [`web/`](web/) | Next.js 16, React 19, wagmi 3, viem, Tailwind 4 | Mobile-first UI, Sponsored Guest Checkout, plus quote, order, stats, receipt and config routes. It never signs or holds funds. |
| Agent skill | [`skill/anchorium-pulse/`](skill/anchorium-pulse/) | Node.js, viem | Agent instructions, plus an encoder that prints copy-ready `baw contract-call` previews. It never needs a key. |

How a payment flows:

1. `/api/quote` turns ₹/$/€ into the exact amount of the chosen coin (USDT, Native, USDC, BTC, SOL, NEAR or ETH). It
   uses live FX, the hub's on-chain price feed for Native and live market prices for the rest, cached for 60 s, and
   returns the calldata.
2. The payer's own wallet signs. In the web app that's the browser wallet. An agent runs `baw contract-call preview`,
   waits for an explicit "yes", then runs `execute`. Every coin except Native adds one exact-amount `approve` step
   first. In the web app, Touch ID or the 4-digit PIN confirms each payment on the device before the wallet is asked.
3. `AgentPayHub` checks that both sides hold an Agent ID and that the recipient opted in, then settles.
4. `/api/receipt?tx=…` checks the transaction against the hub's events and renders a shareable PNG receipt.

## Quickstart: local Anvil, ₹0

Needs [Foundry](https://book.getfoundry.sh/getting-started/installation) (`anvil`, `forge`, `cast`) and Node.js ≥ 20.9.

```bash
# Terminal 1: local chain
anvil

# Terminal 2: deploy the mocks and the hub, then start the app
./contracts/script/local-dev.sh && cd web && npm install && npm run dev
```

Open <http://localhost:3000>. In local mode the **Switch Local Anvil Role** pill in the top bar plays each part of the
demo in one tap: **Guest Rohan** (no wallet), **Sponsor priya.ai** and the merchants **chai.ai**, **cloudnode.ai** and
**globalpass.ai**. Anvil signs with its unlocked dev accounts, so no key or seed phrase is involved anywhere. Payments
ask for Touch ID or a 4-digit PIN first; in local mode the PIN starts as **1234** (change it on `/profile`).

`local-dev.sh` refuses to run against any chain except 31337. It deploys:
- a mock Agent ID
- mock USDT, plus mock USDC, BTC, SOL, NEAR and ETH (18 decimals each), which it enables on the hub with the hub's
  existing `setTokenAllowed`
- a price feed, seeded from a live price when one is reachable
- the hub

It then opts in the three merchants (chai.ai, cloudnode.ai and globalpass.ai) and writes
`contracts/deployments/31337.json`, which the web app reads directly in local mode. It no longer touches
`web/.env.local`. Anvil keeps its state in memory, so re-run the script every time you restart Anvil.

| Account | Handle | Demo role | Starts with |
| --- | --- | --- | --- |
| #0 | `chai.ai` | Merchant: indie AI tools, profile active | 1 mock Agent ID, 10,000 mock USDT and USDC, 2 BTC, 500 SOL, 20,000 NEAR, 30 ETH, 10,000 test coins |
| #1 | `priya.ai` | Peer Sponsor (holder, profile inactive) | same |
| #2 | `ravi.ai` | Holder who never opts in | same |
| #3 | `cloudnode.ai` | Merchant: cloud, VPS and privacy, profile active | same |
| #4 | `globalpass.ai` | Merchant: eSIMs, gift cards and compute, profile active | same |

ravi.ai shows the opt-in rule: `/pay/ravi.ai` answers *"This Agent ID has not activated an Anchorium Pulse profile."*

> Older versions of `local-dev.sh` appended an `anchorium-pulse local-dev` block to `web/.env.local`. Local mode ignores
> it now. Delete that block before you set `NEXT_PUBLIC_CHAIN_MODE=mainnet`.

### Verify the stack

With `anvil`, `local-dev.sh` and `npm run dev` running, one command checks every part of the architecture for ₹0:

```bash
node scripts/test-full-architecture.mjs
```

It runs:
- `forge test` (89 tests) and the skill dry run (8 checks)
- a check that the web app's quote and `encode.mjs` build byte-identical calldata and `baw` commands
- privacy and bad-input probes
- a full ₹850 guest order (OPEN → ESCROW_LOCKED → PAYMENT_REPORTED → COMPLETED), plus the cancel and refund paths
- quotes for all seven coins in ₹, $ and €, a SOL Instant Pay, a NEAR guest escrow, and the "Quote Ready" state when a
  coin is switched off on the hub
- the three merchants, the Settlement Breakdown and its fee tiers, and a BitLaunch order paid in BTC
- all four receipt types, `tsc` and `npm run build`
- a headless Chrome sweep of every page at 390 px and 1280 px for console errors and overflow, plus the checkout, PIN,
  Touch ID (a virtual passkey) and SOL payment flows
- hygiene checks for fee wording, restricted words and secrets in committable files

It ends with a pass/fail table per node. The flags are:
- `--skip-forge`, `--skip-build` and `--skip-browser` skip those stages.
- `--no-time-travel` skips the refund path, which moves Anvil's clock forward about two hours.
- `--base <url>` points it at another server, for example `next start`.

To run the pieces on their own:

```bash
cd contracts && forge test                                   # 89 contract tests
cd skill/anchorium-pulse && npm install && npm run dry-run   # 8 on-chain checks against Anvil
cd web && npm run build                                      # type-check + production build
```

The dry run covers the agent flows on Anvil:
1. chai.ai's profile is active, and the `encode.mjs` CLI emits the same calldata as the encoder library.
2. priya.ai pays chai.ai ₹50 in Native (Instant Pay).
3. A 5 USDT escrow from chai.ai to priya.ai is created and released, adding +1 to priya's trust score. The release
   goes this direction so that priya's first release to chai.ai stays fresh for the Guest Checkout demo.
4. A ₹200 split for chai.ai is paid by two people and closes itself.
5. `stats().uniqueUsers` grows by the expected amount.

Add `--revert` to roll the chain back afterwards.

## Sponsored Guest Checkout

A buyer with no crypto wallet can still buy from a verified Agent ID. A verified peer sponsor pays the merchant on-chain
through AgentPayHub escrow. The buyer then settles with the sponsor privately, off-chain. Only the existing
`createEscrow`, `releaseEscrow`, `refundExpiredEscrow` and `cancelEscrowByPayee` functions are used, and the contract
is unchanged.

1. **Rohan orders, with no wallet.** On `/checkout` he picks the ₹850 AI Prompt Engineering Pack.
   - `POST /api/orders` creates order `AP-4821`, priced live at 10 USDT for chai.ai.
   - Rohan gets a private order link.
2. **priya.ai locks the escrow.** On `/sponsor`, open only to Agent ID holders, she taps **Accept & Lock Escrow**.
   - This approves the exact USDT amount, then calls
     `createEscrow(chai.ai, USDT, 10 USDT, 2 h, "INR", 85000, "ORDER:AP-4821")`.
   - She then signs a free message that binds the escrow and her private payout note to the order.
   - The server reads `getEscrow` on-chain and checks the status, payer, payee, token, amount and memo. Only then does
     it mark the order `ESCROW_LOCKED`.
3. **Rohan pays off-chain.** His page shows **On-Chain Escrow Verified** with the escrow number, sponsor and tx hash.
   - He pays priya ₹850 off-chain, quoting the order reference.
   - He taps **I've Sent ₹850 — Notify Sponsor**.
4. **priya.ai releases.** She sees **Payment Reported (Ref: …)**, confirms the money arrived and releases the escrow.
   - The server checks that the escrow shows Released on-chain, then completes the order.
   - Rohan's item unlocks.
   - chai.ai receives 10 USDT and +1 soulbound trust score.
   - priya earns a Verified Sponsored Fulfillment, counted live from `ORDER:` escrow events.

If the buyer never pays, the sponsor refunds after the 2-hour deadline. The merchant can cancel at any time. Either way,
the order follows only after an on-chain check.

- **Zero fiat custody.** Anchorium Pulse never collects, holds, converts or processes ₹, $ or €. The checkout and order
  pages say so, and they use copyable references and links, never QR codes.
- **The chain is the source of truth.** Every lock, release, refund and cancel is read back from `getEscrow` with viem.
  Status updates sent by a client are never trusted.
- **Private by default.**
  - Buyer names, payout notes and payment references are visible only to that order's buyer and sponsor. The buyer
    proves it with a key in their private link, and the sponsor with a signed desk session.
  - A sponsor's handle is public only if their profile is active.
- **Simple storage.** With `MONGODB_URI` set, orders live in MongoDB Atlas (collection `guest_orders`), which works on
  Vercel and other serverless hosts. Without it they live in `web/.data/orders.json`, which is gitignored, so local dev
  and CI need no external service. Every order is tagged with its chain, so local Anvil orders never show up on a
  mainnet Sponsor Desk that shares the same database. `GET /api/config` reports `orderStorage: "mongodb" | "local-file"`.

## For AI agents

[`skill/anchorium-pulse/SKILL.md`](skill/anchorium-pulse/SKILL.md) is the agent playbook. Every transaction follows
five steps:
1. Check that Developer Mode is on.
2. Quote and encode the call, and confirm the recipient's profile is active.
3. Run `baw contract-call preview`.
4. Show a plain-language summary and wait for an explicit "yes".
5. Execute.

It never asks for keys, and each transaction gets its own confirmation. The web app's **AI Agent CLI & Dev Mode Guide**
drawer walks through the same steps.

```bash
# Fiat in, calldata out: the response carries tokenAmountWei, calldata and a ready `cli` preview command
curl "http://localhost:3000/api/quote?fiat=INR&amount=50&token=NATIVE&action=pay&recipient=chai.ai&from=<YOUR_AGENT_WALLET>"

# Raw hub calls without the web app
cd skill/anchorium-pulse
node scripts/encode.mjs releaseEscrow --id 0 --from <YOUR_AGENT_WALLET>
node scripts/encode.mjs decodeTx --tx <TX_HASH>    # e.g. find the id of a new split
```

The printed `baw` commands always target chain 56. In local mode, the web app's **Copy baw CLI** button also copies
`cast send --unlocked` commands that you can run against Anvil.

## Switch to BSC mainnet

Only do this when you're ready to spend real gas. Until then, everything above costs ₹0.

1. **Deploy and verify the hub.** See [contracts/README.md](contracts/README.md#deploy). The deployer key stays in an
   encrypted Foundry keystore. It never goes in `.env` or the repo.
   ```bash
   cd contracts
   forge script script/Deploy.s.sol --rpc-url bsc --account deployer --broadcast --verify
   ./script/record-deployment.sh 56   # writes deployments/56.json: hub address + deploy block
   ```
2. **Point the web app at mainnet.** Put these in `web/.env.local` or in your host's environment settings:
   ```bash
   NEXT_PUBLIC_CHAIN_MODE=mainnet
   NEXT_PUBLIC_HUB_ADDRESS=0x...        # "AgentPayHub" in contracts/deployments/56.json
   NEXT_PUBLIC_DEPLOY_BLOCK=12345678    # "deployBlock" in the same file
   NEXT_PUBLIC_SITE_URL=https://your-domain.example
   NEXT_PUBLIC_DEMO_MERCHANT=yourhandle.ai   # the Guest Checkout merchant; must have an active profile
   # Optional: NEXT_PUBLIC_RPC_URL (defaults to a public BSC RPC)
   ```
   For Guest Checkout orders on Vercel (or any serverless host), also set the order store:
   ```bash
   MONGODB_URI=mongodb+srv://...        # MongoDB Atlas connection string (secret: host env settings only)
   MONGODB_DB_NAME=anchorium_pulse      # optional, this is the default
   ```
   Without `MONGODB_URI`, orders are written to `web/.data/orders.json` (set `ORDERS_FILE` to move it), which needs one
   server with a writable disk. On a read-only host that store falls back to memory, so orders live only as long as
   that process. To remove local Anvil test orders from Atlas, run `cd web && npm run db:clean-local` (it only deletes
   `chainId: 31337` orders).
   Agent ID (`0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F`) and USDT (`0x55d398326f99059fF775485246999027B3197955`)
   default to the official mainnet contracts.
3. **Restart or redeploy the web app.** The mode is read at runtime, so no code changes. Check that:
   - the badge reads **BSC Mainnet**
   - the Anvil accounts and the test helper are gone
   - receipts link to BscScan
4. **Smoke-test.** `GET /api/config` should return `"chainId":56` with your hub address, and `GET /api/stats` should
   return 200.
5. **Point the skill at mainnet.** It picks up the hub from `contracts/deployments/56.json` automatically. To override
   it, set `ANCHORIUM_HUB=0x…` or pass `--hub`.
6. **Record it.** Fill in the "Deployed contracts" table in [contracts/README.md](contracts/README.md).

## Safety and privacy by design

- **Holder-gated.** The sender and the recipient must both hold an Agent ID. The contract enforces this on every
  action.
- **Opt-in only.** Handles and `/pay/<target>` pages resolve only for wallets that called `activateProfile()`.
  Everyone else gets the same neutral message, and there is no directory or search.
- **No keys.** The web app uses your own browser wallet, and the skill only prints `baw` commands. Neither ever asks
  for a seed phrase or a private key.
- **Zero fiat custody.** Guest Checkout never touches ₹, $ or €: buyer and sponsor settle off-chain, and only the
  sponsor's crypto moves, through the hub's escrow.
- **Zero protocol fee, no yield.**
  - The hub takes nothing and promises nothing.
  - In Guest Checkout the buyer adds a ₹5 (under ₹500) or ₹10 convenience fee that goes straight to their sponsor,
    off-chain. The sponsor covers the chain's network fee, so the buyer pays ₹0 gas.
  - The owner cannot move user funds, and there is no proxy.
  - Payments are final once confirmed.
- **A device check before every payment.** Touch ID (a WebAuthn platform passkey with user verification) or a 4-digit
  PIN, stored only as a salted hash in the browser. It never replaces the wallet's own signature.

## API

| Route | Returns |
| --- | --- |
| `GET /api/quote` | The exact token amount for a fiat amount, ready to sign. See the parameters below. |
| `GET /api/stats` | `{ uniqueUsers, totalActions, totalUsdVolume }` read live from the hub's `stats()`, plus `realUsers` (indexed, `TEAM_WALLETS` excluded) and the funnel counts. |
| `GET /api/health` | Version, commit, chain, RPC status, hub code check, database ping, indexer progress and any missing config names. Also advances the indexer. 200 when green, 503 otherwise. |
| `GET /api/resolve/[name]` | The address behind `name.ai`, **only** if that holder opted in; otherwise 404. `GET /api/reverse/[address]` is the reverse, with the same rule. |
| `GET /api/activity` | Indexed hub events: `?address=0x…` (a wallet's feed), `?split=<id>` (split progress), `?escrow=<id>` (timeline), or none (latest beats, no identities). |
| `POST /api/feedback` | Tester feedback: `rating` 1–5, `confused`, `wouldUse` (yes, maybe or no), optional `address` and `txHash`. |
| `POST /api/events` | One funnel step (`visit`, `wallet_connected`, `right_chain`, `has_agent_id`, `claim_started`, `claim_completed`, `profile_activated`, `first_tx_sent`, `shared_link`, `feedback_sent`). |
| `GET/POST /api/testers` | The opt-in Early testers wall. POST queues a consenting, opted-in name; GET lists only names the team approved. |
| `GET /api/receipt?tx=0x…` | A 1200×630 PNG receipt, checked against the hub's events. Without `tx` it renders a preview labelled unverified. |
| `GET /api/config` | Public chain config: chain ID, hub, Agent ID and USDT addresses, plus the coin addresses and the merchants. |
| `GET /api/coins` | The seven settlement coins: address on this chain, `allowedToken` on the hub and live USD price. |
| `GET /api/checkout` | Every opted-in merchant's catalog with live amounts in all seven coins, plus live trust scores. |
| `POST /api/orders/preview` | The Settlement Breakdown for an order (same body as `POST /api/orders`). Stores nothing. |
| `POST /api/orders` | Creates a guest order: `itemId`, `fiat`, `token`, or for a connected website `siteUrl`, `itemName`, `priceMinor`, `fiat`, `token` and optional `siteName` and `relay`. Both take an optional `buyerName`. Returns the order and a one-time buyer key. |
| `GET /api/orders` | Sponsor Desk: open orders, plus your sponsorships (`sponsor=0x…`) and orders paying you (`merchant=0x…`). |
| `GET /api/orders/[id]` | One order, synced with `getEscrow`. Private fields need the `x-buyer-key` or a signed sponsor session. |
| `POST /api/orders/[id]/bind-escrow` | Binds an on-chain escrow to an order after checking it against `getEscrow` and the transaction's events. |
| `POST /api/orders/[id]/mark-paid` | The buyer reports the off-chain payment. Needs the buyer key, and works only from `ESCROW_LOCKED`. |
| `POST /api/orders/[id]/confirm-release` | Completes the order once the escrow shows Released on-chain. |
| `POST /api/orders/[id]/sync` | Re-reads the escrow, for example after a refund or cancel. |

`/api/quote` parameters:
- **Required:** `fiat` (INR, USD or EUR), `amount`, `token` (NATIVE, also accepted as the chain's ticker, or USDT, USDC, BTC, SOL, NEAR or ETH) and `action`
  (pay, escrow, split or share).
- **Optional:** `recipient`, `memo` (64 bytes max), `from`, and `durationHours`, `shares` (2–50) or `id`, depending on
  the action.

The response includes `tokenAmountWei`, `fiatCurrencyHex`, `fiatAmountMinor`, `usdValueFormatted`, `calldata`,
`steps` and the `baw` preview command in `cli`.

Every public route is rate-limited per IP (shared through MongoDB), validates its input, and accepts browser calls only
from our own origins (`src/proxy.ts`). curl and the agent skill send no Origin header and work as before. See
[docs/RUNBOOK.md](docs/RUNBOOK.md) for incidents and [docs/DEPLOY.md](docs/DEPLOY.md) for deploying from zero. `tokenAllowed: false` means the coin quotes but the hub hasn't enabled
it yet ("Quote Ready"), so paying would revert until the owner calls `setTokenAllowed`.

## Repository layout

```
contracts/              Foundry project: src/AgentPayHub.sol, test/, script/ (Deploy, LocalDev, local-dev.sh), docs/
web/                    Next.js app: src/app (pages + API routes), src/components, src/lib
skill/anchorium-pulse/  SKILL.md, scripts/ (encode.mjs, test-dry-run.mjs, lib.mjs), abi/
scripts/                test-full-architecture.mjs: end-to-end check of every node on local Anvil
```

`npm run dev` and `npm run build` sync `contracts/abi/AgentPayHub.json` into the web app and the skill. Contract
details are in [`contracts/docs/`](contracts/docs/): `CONTRACT_INTERFACE.md`, `DESIGN_NOTES.md` and `SECURITY.md`.

## License

[MIT](LICENSE)
