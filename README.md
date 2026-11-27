# Anchorium Pulse

**Pay any verified Agent ID in ₹, $ or €, settled on-chain.**

Anchorium Pulse makes the soulbound Agent ID a payment identity. Holders can send instant payments, lock funds in a
smart escrow that builds a soulbound trust score, and split bills. They can do it from a mobile-first web app, or an AI
agent can do it for them through the Agentic Wallet CLI (`baw`).

The whole stack runs on a local Anvil chain for **₹0**. Setting one environment variable points the same code at
BSC mainnet (chain ID 56).

> No fees · No yield · No custody of keys · Profiles are strictly opt-in

## Architecture

```
            ┌──────────────────────────────┐          ┌──────────────────────────────────┐
  People ──▶│ web/   Next.js app           │          │ skill/anchorium-pulse/           │◀── AI agents
            │  Instant Pay · Escrow · Split│          │  SKILL.md  (5-step confirm flow) │
            │  /profile · /pay · /split    │◀─────────│  encode.mjs → baw preview cmds   │
            │  /api/quote   /api/stats     │  quotes  └────────────────┬─────────────────┘
            │  /api/receipt /api/config    │                           │ baw contract-call
            └──────────────┬───────────────┘                           │ preview → "yes" → execute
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
| Web app + API | [`web/`](web/) | Next.js 16, React 19, wagmi 3, viem, Tailwind 4 | Mobile-first UI plus quote, stats, receipt and config routes. It never signs or holds funds. |
| Agent skill | [`skill/anchorium-pulse/`](skill/anchorium-pulse/) | Node.js, viem | Agent instructions, plus an encoder that prints copy-ready `baw contract-call` previews. It never needs a key. |

How a payment flows:

1. `/api/quote` turns ₹/$/€ into the exact Native or USDT amount. It uses live FX plus the hub's on-chain price feed,
   cached for 60 s, and returns the calldata.
2. The payer's own wallet signs. In the web app that's the browser wallet. An agent runs `baw contract-call preview`,
   waits for an explicit "yes", then runs `execute`. USDT adds one exact-amount `approve` step first.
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

Open <http://localhost:3000>, tap **Connect Wallet** and pick **Anvil #0 · alice.ai**. Anvil signs with its unlocked
dev accounts, so no key or seed phrase is involved anywhere.

`local-dev.sh` refuses to run against any chain except 31337. It deploys:
- a mock Agent ID
- mock USDT
- a price feed, seeded from a live price when one is reachable
- the hub

It then writes `contracts/deployments/31337.json` and `web/.env.local`. Anvil keeps its state in memory, so re-run the
script every time you restart Anvil.

| Account | Handle | Starts with |
| --- | --- | --- |
| #0 | `alice.ai` | 1 mock Agent ID, 10,000 mock USDT, 10,000 test coins |
| #1 | `chai.ai` | same |
| #2 | `ravi.ai` | same |

Profiles start inactive. To pay between alice and chai, activate both on **/profile**. The test helper there switches
accounts in one tap. Leave ravi inactive to see the opt-in rule: `/pay/ravi.ai` answers *"This Agent ID has not
activated an Anchorium Pulse profile."*

### Verify the stack

```bash
cd contracts && forge test                                   # 89 contract tests
cd skill/anchorium-pulse && npm install && npm run dry-run   # 8 on-chain checks against Anvil
cd web && npm run build                                      # type-check + production build
```

The dry run covers the core flows on Anvil:
1. Two profiles activate.
2. A ₹50 instant payment goes through.
3. A 5 USDT escrow is created and released, adding +1 to the payee's trust score.
4. A ₹200 split is paid by two people and closes itself.
5. `uniqueUsers` comes out to 3.

Add `--revert` to roll the chain back afterwards.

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
   # Optional: NEXT_PUBLIC_RPC_URL (defaults to a public BSC RPC)
   ```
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
- **No fees, no yield.**
  - The hub takes nothing and promises nothing.
  - The owner cannot move user funds, and there is no proxy.
  - Payments are final once confirmed.

## API

| Route | Returns |
| --- | --- |
| `GET /api/quote` | The exact token amount for a fiat amount, ready to sign. See the parameters below. |
| `GET /api/stats` | `{ uniqueUsers, totalActions, totalUsdVolume }`, read live from the hub's `stats()`. |
| `GET /api/receipt?tx=0x…` | A 1200×630 PNG receipt, checked against the hub's events. Without `tx` it renders a preview labelled unverified. |
| `GET /api/config` | Public chain config: chain ID, hub, Agent ID and USDT addresses. |

`/api/quote` parameters:
- **Required:** `fiat` (INR, USD or EUR), `amount`, `token` (NATIVE or USDT) and `action` (pay, escrow, split or share).
- **Optional:** `recipient`, `memo` (64 bytes max), `from`, and `durationHours`, `shares` (2–50) or `id`, depending on
  the action.

The response includes `tokenAmountWei`, `fiatCurrencyHex`, `fiatAmountMinor`, `usdValueFormatted`, `calldata`,
`steps` and the `baw` preview command in `cli`.

## Repository layout

```
contracts/              Foundry project: src/AgentPayHub.sol, test/, script/ (Deploy, LocalDev, local-dev.sh), docs/
web/                    Next.js app: src/app (pages + API routes), src/components, src/lib
skill/anchorium-pulse/  SKILL.md, scripts/ (encode.mjs, test-dry-run.mjs, lib.mjs), abi/
```

`npm run dev` and `npm run build` sync `contracts/abi/AgentPayHub.json` into the web app and the skill. Contract
details are in [`contracts/docs/`](contracts/docs/): `CONTRACT_INTERFACE.md`, `DESIGN_NOTES.md` and `SECURITY.md`.

## License

[MIT](LICENSE)
