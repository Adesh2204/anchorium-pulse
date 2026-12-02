# Mainnet readiness audit (2026-12-01)

Everything in the repo that is testnet-only, mock, sample, demo or seed, and what happens to it.
Build output folders (`web/.wrangler/`, `.next/`, `.open-next/`, `tsconfig.tsbuildinfo`) also match, but are regenerated
and gitignored; the CI grep check (step 4) runs on fresh `.next`/`.open-next` output.

## Verified mainnet constructor addresses

| Value | Address | Checked against |
|---|---|---|
| Agent ID (SPACE ID Agent ID, symbol `AI`, ERC-721 soulbound) | `0x60b9262456de011f7d15a54cdd8c48baaa8b022f` | [Binance hackathon announcement](https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf); on-chain `name()` = "SPACE ID Agent ID" |
| USDT (BEP-20, "Tether USD", 18 decimals) | `0x55d398326f99059fF775485246999027B3197955` | [BNB Chain explorer, USDT-6D8 asset](https://explorer.bnbchain.org/asset/USDT-6D8); [BNB Chain docs](https://docs.bnbchain.org/bnb-smart-chain/benchmark/design-reference/); on-chain `decimals()` = 18 |
| Chainlink BNB / USD (8 decimals, 0.1% deviation, 27 s heartbeat) | `0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE` | [Chainlink feed addresses, BNB Chain mainnet, `BNB / USD`](https://docs.chain.link/data-feeds/price-feeds/addresses?network=bnb-chain&page=1&search=BNB%2FUSD); [data.chain.link](https://data.chain.link/feeds/bsc/mainnet/bnb-usd); on-chain `description()` = "BNB / USD" |
| Fiat labels | `INR`, `USD`, `EUR` | set in the `AgentPayHub` constructor |

**BscScan: verified by hand (2026-12-01).** All three show "Contract Source Code Verified":

| Address | BscScan shows |
|---|---|
| [Agent ID](https://bscscan.com/address/0x60b9262456de011f7d15a54cdd8c48baaa8b022f#code) | "SPACE ID Agent ID (AI)", contract `HandleRegistry`, BEP-721 |
| [USDT](https://bscscan.com/token/0x55d398326f99059ff775485246999027b3197955#code) | `BEP20USDT`, 18 decimals. BscScan's display symbol is "BSC-USD", but the contract's own `symbol()` returns `"USDT"` (checked on a mainnet fork in `test/fork/DeployPreflight.t.sol`) |
| [Feed](https://bscscan.com/address/0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE#code) | "Chainlink: BNB/USD Price Feed", `EACAggregatorProxy` |

`Deploy.s.sol` re-checks these facts on-chain in `preflight()` before broadcasting (code present, USDT decimals and
symbol, feed decimals and description, positive, fresh price between $10 and $100,000). Each check has a fork test that
makes it fail.

Copy correction from the announcement: the claim path is **Binance App → Wallet → homepage banner → Agent ID**, one per
user, and it does **not** need the Binance MPC Wallet (the Agentic Wallet is separate). AI Pro is not mentioned. Our
README and `/start` currently say "You need AI Pro and an MPC Wallet": that's wrong and will be fixed.

## Contracts

| Item | Where | Action |
|---|---|---|
| `MockAgentID`, `MockERC20`, `MockAggregator` | `contracts/test/mocks/` | Stay (tests only) |
| Mock deploys + mock Agent ID mints for 97/31337 | `contracts/script/Deploy.s.sol` | Move to a separate `DeployDev.s.sol`; `Deploy.s.sol` becomes mainnet-only (chain 56) and imports no mocks |
| Anvil seed accounts and handles (`chai`, `priya`…) | `contracts/script/LocalDev.s.sol`, `local-dev.sh` | Stay (local dev only, never in the web bundle) |
| `alice`/`bob` and sample handles | `contracts/test/**` | Stay (tests) |
| Chain 97 RPC alias | `contracts/foundry.toml`, `contracts/.env.example` | Keep for staging only, comment it as such |
| `chai.ai` examples | `contracts/README.md`, `docs/CONTRACT_INTERFACE.md`, `DESIGN_NOTES.md`, `SECURITY.md`, NatSpec | Replace with `<name>.ai` |
| Staleness comment "heartbeat ~60s" | `Deploy.s.sol` | Correct to 27 s (window of 15 min stays) |

## Web app (production bundle)

| Item | Where | Action |
|---|---|---|
| Hero captions `₹400 → chai.ai`, `$12 → cloudnode.ai`, `€9 → globalpass.ai` | `landing/landing-view.tsx` | Remove captions, keep currency animation |
| "Pay chai.ai ₹50" terminal sample, "Split a chai with three friends" | `landing/landing-view.tsx` | `<their-name>.ai` / `<amount>`, "Split a bill" |
| Agent console demo (`chai.ai ₹50`) | `dashboard/agent-console.tsx` | Placeholders, labelled as an example of the command shape |
| How-it-works story (Rohan, priya.ai, chai.ai, order AP-4821) | `how-it-works.tsx` | Rewrite without people/amounts |
| "Split a chai (₹40 for 4)" preset + `?preset=chai` | `start-strip.tsx`, `split-form.tsx`, `dashboard-view.tsx` | "Split a bill", no prefilled values |
| Input hints `chai.ai or 0x…` | `form-parts.tsx`, `hooks.ts`, `api/resolve` error text | "Enter their .ai name or 0x address" |
| `/start` prompts "for chai", "Split ₹40 for chai between 4" | `start-guide.tsx` | `<amount>`, `<note>` placeholders |
| Practice mode: badge switch, `PracticeMint`, faucet link, practice URL | `navbar.tsx`, `agent-id-claim.tsx`, `start-guide.tsx`, `start-strip.tsx`, `dashboard-view.tsx`, `terms` | Remove from production build; staging only |
| Chain 97 config, testnet RPCs, `bscTestnet` | `config.server.ts`, `chains.ts`, `config-types.ts`, `health`, `next.config.ts`, `indexer.server.ts` | Kept only when `NEXT_PUBLIC_CHAIN_MODE=testnet` (staging Worker); CI grep fails if `97`/testnet appears in the mainnet build |
| Demo Shop / Guest Checkout catalogue (fake VPS, eSIM, gift card items; merchants `chai`, `cloudnode`, `globalpass`; "Demo Settlement Relay") | `lib/catalog.ts`, `connect-sites.ts`, `checkout-view.tsx`, `order-tracker.tsx`, `sponsor-desk.tsx`, `navbar.tsx`, `pulse-notes.tsx`, footer | **Decision needed** (see plan) |
| Mock settlement coins (USDC/BTC/SOL/NEAR/ETH mints), `DEMO_PIN` 1234 | `profile-view.tsx`, `payment-auth.ts`, `auth-gate-modal.tsx` | Local-mode only already; gate so they tree-shake out of mainnet |
| Anvil role switcher ("Guest Rohan") | `role-switcher.tsx`, `connect-sheet.tsx` | Local-mode only; same gating |
| `.env.example` practice/demo vars | `web/.env.example` | Rewrite for mainnet + staging |

## Docs and launch kit

`README.md` (practice URL, "Split ₹40 for chai", MPC/AI Pro claim), `docs/DEPLOY.md`, `docs/DEPLOY_PLAN.md`,
`docs/RUNBOOK.md`, `launch/outreach.md`, `launch/plan.md`, `launch/testers.md`,
`skill/anchorium-pulse/SKILL.md` + `scripts/test-dry-run.mjs`, `scripts/test-full-architecture.mjs`: replace sample
names and practice-mode copy; keep test scripts as tests.

## Database (`anchorium_pulse`)

Listing (counts + filters) comes in step 4 via `web/scripts/db-audit.mjs`. Nothing is deleted without a yes.
