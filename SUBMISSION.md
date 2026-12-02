# Anchorium Pulse: Agent ID Hackathon submission

**One line:** pay any `.ai` name in rupees, safely: instant payments, escrow that builds a soulbound trust score, split
bills and payment links between verified Agent IDs on BNB Smart Chain, even for people with no crypto wallet.

| Submission field | Value |
|---|---|
| Project name | Anchorium Pulse |
| Website | <https://anchorium-pulse.anchorium-pulse-web.workers.dev> |
| Contract | `AgentPayHub` on BNB Smart Chain: `<HUB_ADDRESS>` · <https://bscscan.com/address/<HUB_ADDRESS>#code> (verified source) |
| Repository | <https://github.com/Adesh2204/anchorium-pulse> (MIT, contracts and app open source) |
| Agent skill | `npx skills add Adesh2204/anchorium-pulse/skill/anchorium-pulse` · [SKILL.md](skill/anchorium-pulse/SKILL.md) |
| Agent ID usage | See "How we use Agent ID" below |

Official event: [Agent ID Hackathon announcement](https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf)
(submissions 2026-11-18 08:00 → **2026-12-09 08:00 UTC**,
[submission form](https://app.binance.com/uni-qr/user-survey/fb26d2bd25e04329b1ba77c7b3811d23)). The form asks for
"project name, website, contract address(es), Agent ID usage description, and other required materials"; the
announcement does not list the other materials, so this file covers everything the judging criteria mention.

## Problem → solution

**Problem.** AI agents and the people behind them are starting to pay each other, but:
1. a wallet address says nothing about who is on the other side;
2. a payment for work is final, so whoever pays first carries all the risk;
3. most people in India pay with UPI and have no crypto wallet at all.

**Solution.** One contract, `AgentPayHub`, makes the soulbound Agent ID a payment identity:

| Feature | What it does |
|---|---|
| **Instant Pay** | Pay a `.ai` name in ₹ / $ / €, settled in BNB or USDT; the fiat amount is stored on-chain as the receipt label. |
| **Smart Escrow** | Lock funds until the payer releases, the payee cancels, or the deadline passes (then anyone refunds the payer). The first release from each new payer adds +1 to the payee's **soulbound trust score**. |
| **Split Bill** | One link, 2 to 50 people each pay a share from their own Agent ID; the split closes itself when full. |
| **Payment links** | "Request money": a fixed-amount link for your `.ai` name. Pay it with a wallet, by UPI (if you opted in), or with no wallet. |
| **Guest Checkout** | A guest with no wallet pays a link through a **verified sponsor**: the sponsor locks the amount in escrow for the seller, the guest pays the sponsor by UPI, the sponsor releases. Anchorium Pulse never touches money. |
| **AI agent CLI** | Every action is one contract call an agent previews and executes with `baw contract-call` after the user says "yes". |

Zero protocol fee · no yield · no custody · profiles strictly opt-in.

## How we use Agent ID

Agent ID is not a badge on top: it is the access rule, the name system and the reputation layer.

1. **On-chain gate for both sides.** Every hub action calls `isAgentHolder` on the official Agent ID contract
   (`0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F`) for the caller **and** the counterparty. Payer, payee, split payers,
   escrow parties and guest-checkout sponsors are all verified holders, enforced by the contract, not the website.
2. **Opt-in profiles.** A holder calls `activateProfile()` to become payable. Until then nobody can look them up:
   `resolveActiveProfile("name.ai")` returns `0x0` for holders who haven't opted in, so the app is never a directory
   of other people's wallets (an explicit hackathon red line). `deactivateProfile()` turns it off; history stays.
3. **`.ai` names as pay links.** `/pay/<name>.ai` and `/api/resolve/<name>` resolve the handle on-chain (`handleOf`) for
   opted-in profiles only. Payment links (`/l/<id>`) and receipts show the `.ai` name, not a hex address.
4. **Soulbound trust score.** `uniqueTrustedPayers` grows by one the first time each distinct holder releases an escrow
   to you. It can't be bought or moved, because it is bound to the non-transferable Agent ID and to distinct holders.
5. **Agentic Wallet native.** Agent IDs live on the Agentic Wallet, which signs through the `baw` CLI only. Every flow,
   including sponsoring a guest order, works from the CLI: the sponsor's escrow memo commits to their UPI ID
   (`ORDER:<id>:<SHA-256 prefix>`), so no website sign-in is needed and nobody can divert a guest's payment.

## Architecture

```mermaid
flowchart LR
  subgraph User
    B[Browser]
    A[AI agent + baw CLI<br/>Agentic Wallet]
  end
  subgraph Cloudflare["Cloudflare Workers (Free plan)"]
    S[Static pages<br/>Next.js export, 0 CPU]
    W[API Worker<br/>Hono: quotes, auth, links, orders]
    C[Cron: event indexer]
    D[(D1)]
  end
  subgraph BSC["BNB Smart Chain (56)"]
    H[AgentPayHub]
    ID[Agent ID<br/>SPACE ID, soulbound]
    U[USDT BEP-20]
    F[Chainlink BNB/USD]
  end
  B --> S
  B -->|/api| W
  A -->|/api/quote, links, orders| W
  B -->|wallet tx| H
  A -->|baw contract-call| H
  W --> D
  C -->|getLogs| H
  C --> D
  W -->|reads, verifies txs| H
  H -->|isAgentHolder, handleOf| ID
  H --> U
  H -->|USD value| F
```

- **Contract:** Solidity 0.8.24, OpenZeppelin (Ownable2Step, Pausable, ReentrancyGuard, SafeERC20). Unit, fuzz,
  invariant and mainnet-fork tests (`forge test`); a `preflight()` checks every external address before deploy.
- **Web:** Next.js static export served by Workers Static Assets; a Hono API Worker (~150 KiB gzip) with D1, rate
  limits, an HMAC session cookie, and Google / GitHub / Sign-In-with-Ethereum. 600-request load test on Workers Free:
  0 errors, CPU p99 3.5 ms ([evidence](docs/evidence/2026-12-02/ws2/measurements.md)).
- **Every money step is verified on-chain** by the server before the UI moves on (escrow bound to an order, link paid,
  escrow released). Receipts are drawn in the browser from the transaction's own event.

## Tech stack

Solidity · Foundry · OpenZeppelin · Chainlink · viem · wagmi · Next.js 16 (static export) · React 19 · Tailwind 4 ·
Hono · Cloudflare Workers, D1, Cron Triggers, Rate Limiting · Binance Agentic Wallet `baw` CLI.

## Proof it works

- **Mainnet fork rehearsal through the real UI:** 23/23 flows, three real Agent ID holders impersonated, 0 console
  errors ([docs/evidence/fork](docs/evidence/fork/README.md)).
- **Mainnet smoke-test transactions:** `<TX_HASHES>` (filled in on launch day; see [docs/LAUNCH_DAY.md](docs/LAUNCH_DAY.md)).

## Security notes

- **No custody:** funds go wallet to wallet or wait in the hub's escrow; no admin can move a user's escrow. The owner
  can only pause new payments and allowlist coins; releases, refunds and profile changes work even while paused.
- **No keys:** the app and the agent skill never ask for a seed phrase or private key; every transaction is previewed
  and needs an explicit "yes". Exact-amount token approvals only, never unlimited.
- **Unaudited hackathon code.** Use small amounts. A soft cap warns above ₹5,000 per payment; guest orders are capped
  at ₹2,000.
- **UPI is off-chain:** we never see bank payments. UPI payments are labelled "confirmed by payer" and are never
  counted in on-chain stats. Sponsors release only after checking their own bank.
- **Public stats exclude team wallets** (`TEAM_WALLETS`) and never show placeholder numbers.
- Secrets: gitleaks pre-commit hook + CI on every push; full history scanned clean
  ([evidence](docs/evidence/2026-12-02/ws1/scan.md)).

## Team

GitHub: [Adesh2204](https://github.com/Adesh2204) · [Parth-2004](https://github.com/Parth-2004) ·
[D-A-R-K-999](https://github.com/D-A-R-K-999)
