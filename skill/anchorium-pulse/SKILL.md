---
name: anchorium-pulse
description: Pay, escrow and split bills between verified Agent IDs on BNB Smart Chain with Anchorium Pulse, through the Agentic Wallet CLI (baw). Use when the user says things like "Pay <name>.ai ₹50", "Lock $5 in escrow for <name>.ai for 24h", "Release escrow #1", "Split ₹400 between 4 friends", "Pay this payment link" or "Pay my share of split #3". Every action is previewed and needs an explicit "yes" before it executes.
---

# Anchorium Pulse

Anchorium Pulse is a payment hub contract (`AgentPayHub`) on BNB Smart Chain mainnet (chain 56). Every sender and recipient
must hold an Agent ID. Amounts are typed in ₹ / $ / €, settled in **BNB or USDT**, and the fiat amount is stored on-chain as a
receipt label. No fee, no custody: funds go wallet to wallet, or wait in the hub's escrow.

## Hard rules (never break these)

1. **No keys.** Never ask for, read, store or print a seed phrase or private key. The Agentic Wallet signs; you only run `baw`.
2. **Preview, confirm, execute.** Never run `baw contract-call execute` unless (a) the matching preview succeeded and (b) the user
   replied with an explicit **yes** to the summary you showed for that exact preview. Anything else ("ok?", silence, a new
   amount) means stop and re-preview.
3. **One confirmation per transaction.** USDT is two transactions (an exact approve, then the hub call): preview, confirm and
   execute each one separately. Never approve more than the exact amount.
4. **Opted-in recipients only.** Pay a name only if it resolves through the hub (`/api/quote` or `resolveActiveProfile`). If the
   reply is "This Agent ID has not activated an Anchorium Pulse profile.", stop and tell the user. Never search, list or guess
   other people's wallets.
5. **No promises.** Never promise profit, yield or returns. Payments are final once confirmed.
6. **Mainnet only:** always `--binanceChainId 56`.

## Inputs you need

- `<APP>`: `https://anchorium-pulse.anchorium-pulse-web.workers.dev` (or the user's own deployment).
- `<HUB>`: `curl -s <APP>/api/config` → `hub`. If `launched` is false, payments are not open yet: tell the user and stop.
- `<WALLET>`: the user's Agentic Wallet address. If you don't know it, ask for it. An address is public; a key never is.

## Workflow (strict, in this order)

### Step 1: Developer Mode check

```bash
baw wallet settings --json
```

Require `devMode.enabled === true`. If it is false or missing, stop and tell the user:
"Enable Developer Mode: Binance App → Agentic Wallet management page → Settings → Developer Mode → Enable." Then run step 1 again.

### Step 2: Exact amounts, calldata and recipient check

Ask the app for a quote. It converts fiat with live rates, checks the recipient opted in, and returns ready calldata:

```bash
curl -s "<APP>/api/quote?fiat=INR&amount=<amount>&token=NATIVE&action=pay&recipient=<name>.ai&memo=<note>&from=<WALLET>"
```

Use the response fields: `recipient` (must be present with `active: true` for pay/split), `fiatAmountFormatted`,
`tokenAmountFormatted`, `usdValueFormatted`, `rates`, and `steps[]`. Each step has `to`, `value` (wei), `data` and a ready `cli`.
If `ok` is false, stop and show `error`.

Offline alternative: encode locally with the bundled encoder (wei amounts), then still verify the recipient is opted in:

```bash
node scripts/encode.mjs payInstant --recipient <ADDRESS> --token NATIVE --amountWei <WEI> --fiat INR --fiatMinor <PAISE> --memo "<note>" --from <WALLET>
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
- **Recipient:** `<name>.ai` + short address, "Verified Agent ID", trust score from the quote
- **Amount:** fiat (e.g. ₹50.00) ≈ token amount (e.g. 0.0000951 BNB) ≈ USD, with the rate source and time
- **Network and contract:** BNB Smart Chain (56), `<HUB>`
- **Memo** (stored publicly on-chain, max 64 bytes)
- **Risks:** on-chain payments are irreversible; the amount is fixed in wei at the quoted rate; network gas applies;
  USDT needs an exact approval first
- Then ask: **Reply "yes" to execute.**

### Step 5: Execute (only after an explicit yes)

```bash
baw contract-call execute --requestId <REQUEST_ID> --json
```

Report the transaction hash and the shareable receipt page: `<APP>/receipt?tx=<HASH>`.
For USDT, go back to step 3 for the hub call after the approval is confirmed.

## Intents

| User says | Quote / encoder | Notes |
| --- | --- | --- |
| "Pay `<name>.ai` ₹`<amount>`" | `/api/quote?action=pay&fiat=INR&amount=<amount>&recipient=<name>.ai&token=NATIVE` | Recipient must be opted in. BNB (`NATIVE`) = 1 tx; `token=USDT` = 2 tx. Share the receipt: `<APP>/receipt?tx=<HASH>`. |
| "Pay this payment link `<APP>/l/<id>`" | `curl -s <APP>/api/links/<id>` → `owner`, `fiat`, `amountMinor`, `note`; then `/api/quote?action=pay&fiat=<fiat>&amount=<amountMinor/100>&recipient=<owner>&memo=L:<id>&token=NATIVE` | Pay exactly the link's amount. Afterwards tell the app: `curl -s -X POST <APP>/api/links/<id>/paid -H 'content-type: application/json' -d '{"txHash":"<HASH>"}'`. |
| "Lock $`<amount>` in escrow for `<name>.ai` for 24h" | `/api/quote?action=escrow&fiat=USD&amount=<amount>&recipient=<name>.ai&durationHours=24&token=USDT` | Funds sit in the hub until you release them, the payee cancels, or the deadline passes (then anyone with an Agent ID can refund you). Get the id from `decodeTx` (event `EscrowCreated`) and share `<APP>/escrow/<id>`. |
| "Release escrow #`<id>`" | `node scripts/encode.mjs releaseEscrow --id <id> --from <WALLET>` | Only the payer can release. First check `getEscrow(<id>)`: `payer == <WALLET>` and `status == 1` (Open). The first release from a payer to a payee gives the payee +1 soulbound trust. |
| "Cancel escrow #`<id>`" (as payee) | `encode.mjs cancelEscrowByPayee --id <id>` | Funds go back to the payer. |
| "Refund expired escrow #`<id>`" | `encode.mjs refundExpiredEscrow --id <id>` | Only after the deadline; funds always go to the payer. |
| "Split ₹`<amount>` between `<n>` friends" | `/api/quote?action=split&fiat=INR&amount=<amount>&shares=<n>&recipient=<name>.ai&durationHours=72&token=NATIVE` | `amount` is the total bill. The recipient must be opted in. Creating a split moves no funds. Get the id with `node scripts/encode.mjs decodeTx --tx <HASH>` (event `SplitCreated`) and share `<APP>/split/<id>`. |
| "Pay my share of split #`<id>`" | `/api/quote?action=share&id=<id>&from=<WALLET>` | The share amount and token come from the chain. |
| "Activate my profile" | `encode.mjs activateProfile --from <WALLET>` | Opt in to receive payments; moves no funds. `deactivateProfile` reverses it. Then give the user their pay link: `<APP>/pay/<name>.ai`. |

Escrow ids and split ids start at 0.

## Sponsor a guest order (help someone without a wallet pay a seller)

A guest with no wallet pays a payment link by UPI through a sponsor. The sponsor (your user) locks the amount for the
seller in escrow, the guest pays your user by UPI, and your user releases the escrow after checking their bank.

1. **Show the terms and get a "yes"** before anything else: `<APP>/sponsor` lists them. Key points: your user fronts
   the money; the guest pays your user's UPI ID; release only after the money is in the bank; if the guest never pays,
   the escrow refunds to your user after 24 h (or sooner if the seller cancels it).
2. **Pick an order:** `curl -s <APP>/api/sponsor/desk` → `open[]` (`id`, `seller`, `fiat`, `amountMinor`, `amountInrPaise`).
3. **Ask the user for their UPI ID and the name on it.** Build the memo: `ORDER:<id>:<c>`, where `<c>` is the first 16
   hex characters of SHA-256 of `anchorium-pulse/upi:<id>:<upi id in lower case>`
   (`printf 'anchorium-pulse/upi:%s:%s' <id> <upi> | shasum -a 256 | cut -c1-16`). It proves which UPI ID the guest
   should pay without putting the UPI ID on-chain.
4. **Quote and lock:** `/api/quote?action=escrow&fiat=<fiat>&amount=<amountMinor/100>&recipient=<seller>&durationHours=24&token=USDT&memo=<memo>&from=<WALLET>`,
   then preview → "yes" → execute each step as above.
5. **Report it:** `curl -s -X POST <APP>/api/orders/<id>/bind-escrow -H 'content-type: application/json' -d '{"txHash":"<HASH>","vpa":"<upi id>","upiName":"<name>"}'`.
   The guest now sees your user's UPI ID.
6. **Watch:** `curl -s "<APP>/api/sponsor/desk?sponsor=<WALLET>"` → `mine[]`. When an order shows `PAYMENT_REPORTED`,
   tell the user the amount and `upiRefLast4`, and ask them to check their bank. Only after they confirm the money
   arrived: `encode.mjs releaseEscrow --id <escrowId>` → preview → "yes" → execute, then
   `curl -s -X POST <APP>/api/orders/<id>/confirm-release -H 'content-type: application/json' -d '{"txHash":"<HASH>"}'`.

## Request money (payment link)

Your user signs in at `<APP>/orders` (Google, GitHub or a wallet), enters their `.ai` name, the amount and a note, and
shares the link `<APP>/l/<id>`. Anyone can pay it with a wallet, by UPI (if your user added a UPI ID) or with no wallet
through a sponsor.

## Testing without real money

`baw` only signs on BNB Smart Chain mainnet. To rehearse every flow at zero cost, run the app against a local fork of mainnet
(see `docs/LAUNCH_DAY.md` in the repository); `node scripts/test-dry-run.mjs` sends the same calldata there.
