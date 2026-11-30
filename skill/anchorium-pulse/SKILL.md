---
name: anchorium-pulse
description: Pay, escrow and split bills between verified Agent IDs on BSC with Anchorium Pulse, through the Agentic Wallet CLI (baw). Use when the user says things like "Pay chai.ai ₹50", "Lock $5 in escrow for chai.ai for 24h", "Release escrow #1", "Split ₹400 between 4 friends" or "Pay my share of split #3". Every action is previewed and needs an explicit "yes" before it executes.
---

# Anchorium Pulse

Anchorium Pulse is a payment hub contract (`AgentPayHub`) on BSC mainnet. Every sender and recipient must hold an Agent ID.
Amounts are typed in ₹ / $ / €, settled in the native coin, USDT or another coin the hub allowlists (USDC, BTC, SOL, NEAR,
ETH), and the fiat amount is stored on-chain as a receipt label.

## Hard rules (never break these)

1. **No keys.** Never ask for, read, store or print a seed phrase or private key. The Agentic Wallet signs; you only run `baw`.
2. **Preview, confirm, execute.** Never run `baw contract-call execute` unless (a) the matching preview succeeded and (b) the user
   replied with an explicit **yes** to the summary you showed for that exact preview. Anything else ("ok?", silence, a new
   amount) means stop and re-preview.
3. **One confirmation per transaction.** Every coin except Native is two transactions (exact approve, then the hub call):
   preview, confirm and execute each one separately.
4. **Opted-in recipients only.** Pay a handle only if it resolves through the hub (`/api/quote` or `resolveActiveProfile`). If the
   reply is "This Agent ID has not activated an Anchorium Pulse profile.", stop and tell the user. Never search, list or guess
   other people's wallets.
5. **No promises.** Never promise profit, yield or returns. Payments are final once confirmed.
6. **Mainnet only through baw:** always `--binanceChainId 56`.

## Inputs you need

- `<APP>`: the Anchorium Pulse web app base URL (the user's deployment; `http://localhost:3000` when testing locally).
- `<HUB>`: `curl -s <APP>/api/config` → `hub` (also in `contracts/deployments/56.json`).
- `<WALLET>`: the user's Agentic Wallet address on BSC. If you don't know it, ask for it. An address is public; a key never is.

## Workflow (strict, in this order)

### Step 1: Developer Mode check

```bash
baw wallet settings --json
```

Require `devMode.enabled === true`. If it is false or missing, stop and tell the user:
"Enable Developer Mode: Binance App → Agentic Wallet management page → Settings → Developer Mode → Enable." Then run step 1 again.

### Step 2: Exact amounts, calldata and recipient check

Preferred: ask the app for a quote. It converts fiat with live rates, checks the recipient opted in, and returns ready calldata:

```bash
curl -s "<APP>/api/quote?fiat=INR&amount=50&token=NATIVE&action=pay&recipient=chai.ai&memo=Chai&from=<WALLET>"
```

Use the response fields: `recipient` (must be present with `active: true` for pay/split), `fiatAmountFormatted`,
`tokenAmountFormatted`, `usdValueFormatted`, `rates`, and `steps[]`. Each step has `to`, `value` (wei), `data` and a ready `cli`.
If `ok` is false, stop and show `error`. If `tokenAllowed` is false, the hub hasn't enabled that coin yet ("Quote Ready"):
don't preview it; offer a coin the hub accepts instead (Native and USDT always are).

Offline alternative: encode locally with the bundled encoder (wei amounts), then still verify the recipient is opted in:

```bash
node scripts/encode.mjs payInstant --recipient 0xRECIPIENT --token NATIVE --amountWei 941619583333333 \
  --fiat INR --fiatMinor 5000 --memo "Chai" --from <WALLET>
```

### Step 3: Preview

Run the step's `cli` exactly as given (one step at a time):

```bash
baw contract-call preview --binanceChainId 56 --from <WALLET> --to <HUB> --value <WEI> --inputData <CALLDATA> --json
```

Keep the returned `requestId`. If the preview fails, show the reason and stop.

### Step 4: Show the summary and wait for "yes"

Show the user, in plain words:

- **Action:** e.g. Instant Pay (final), Smart Escrow until <date>, Split bill, Release escrow #N
- **Recipient:** handle + short address, "Verified Agent ID", trust score from the quote
- **Amount:** fiat (e.g. ₹50.00) ≈ token amount (e.g. 0.000951 Native) ≈ USD, with the rate source and time
- **Network and contract:** BSC mainnet (56), `<HUB>`
- **Memo** (stored publicly on-chain, max 64 bytes)
- **Risks:** on-chain payments are irreversible; the amount is fixed in wei at the quoted rate; network gas applies;
  every coin except Native needs an exact approval first
- Then ask: **Reply "yes" to execute.**

### Step 5: Execute (only after an explicit yes)

```bash
baw contract-call execute --requestId <REQUEST_ID> --json
```

Report the transaction hash and the shareable receipt: `<APP>/receipt?tx=<HASH>` (its image is `<APP>/api/receipt?tx=<HASH>`).
For any coin except Native, go back to step 3 for the hub call after the approval is confirmed.

## Intents

| User says | Quote / encoder | Notes |
| --- | --- | --- |
| "Pay chai.ai ₹50" | `/api/quote?action=pay&fiat=INR&amount=50&recipient=chai.ai&token=NATIVE` | Recipient must be opted in. Native = 1 tx; `token=USDT`, `USDC`, `BTC`, `SOL`, `NEAR` or `ETH` = 2 tx. After it lands, share the receipt: `<APP>/receipt?tx=<HASH>`. |
| "Lock $5 in escrow for chai.ai for 24h" | `/api/quote?action=escrow&fiat=USD&amount=5&recipient=chai.ai&durationHours=24&token=USDT` | Funds sit in the hub until you release them, the payee cancels, or the deadline passes (then anyone with an Agent ID can refund you). The deadline is baked into the calldata: preview and execute promptly. Get the id from `decodeTx` (event `EscrowCreated`) and share `<APP>/escrow/<id>` with the payee. |
| "Release escrow #1" | `node scripts/encode.mjs releaseEscrow --id 1 --from <WALLET>` | Only the payer can release. First check it: `getEscrow(1)` must show `payer == <WALLET>` and `status == 1` (Open). The first release from a payer to a payee gives the payee +1 soulbound trust score. |
| "Cancel escrow #1" (as payee) | `encode.mjs cancelEscrowByPayee --id 1` | Funds go back to the payer. |
| "Refund expired escrow #1" | `encode.mjs refundExpiredEscrow --id 1` | Only after the deadline; funds always go to the payer. |
| "Split ₹400 between 4 friends" | `/api/quote?action=split&fiat=INR&amount=400&shares=4&recipient=<WALLET or handle>&durationHours=72&token=NATIVE` | `amount` is the total bill: ₹400 ÷ 4 = ₹100 each. The recipient must be opted in (activate your own profile first if you collect). Creating a split moves no funds (value 0). After executing, get the split id with `node scripts/encode.mjs decodeTx --tx <HASH>` (event `SplitCreated`, `args.id`) and share `<APP>/split/<id>`. |
| "Pay my share of split #3" | `/api/quote?action=share&id=3&from=<WALLET>` | The share amount and token come from the chain. |
| "Activate my profile" | `encode.mjs activateProfile --from <WALLET>` | Opt-in to receive payments; moves no funds. `deactivateProfile` reverses it. Then give the user their pay link: `<APP>/pay/<handle>.ai`. |

Escrow ids and split ids start at 0.

## Local testing (zero cost, no keys)

```bash
anvil                                   # terminal 1
./contracts/script/local-dev.sh         # terminal 2: deploys mocks + hub, writes contracts/deployments/31337.json
cd skill/anchorium-pulse && npm install
node scripts/test-dry-run.mjs           # activate → ₹50 instant pay → escrow + release (trust 0 → 1) → split auto-close
node scripts/encode.mjs payInstant --chain local --recipient 0x70997970C51812dc3A010C7d01b50e0d17dc79C8 --token NATIVE --amountWei 1000 --fiat INR --fiatMinor 5000
```

`baw` only talks to BSC mainnet, so local commands are for reference; the dry run sends the same calldata to Anvil through its
unlocked test accounts.
