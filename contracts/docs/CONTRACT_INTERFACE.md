# Anchorium Pulse — `AgentPayHub` contract interface (hand-off to Layers 2–4)

- **ABI:** [`abi/AgentPayHub.json`](../abi/AgentPayHub.json)
- **Addresses:** [`deployments/56.json`](../deployments/56.json) (mainnet), [`deployments/97.json`](../deployments/97.json) (testnet)
- **Every external function takes primitive parameters only** (address, uint, bytes3, string). There are no
  structs, arrays or nested types, so each one can be encoded by an AI agent and sent from the Agentic Wallet CLI.

## Conventions

| Thing | Encoding |
|---|---|
| Native coin | `token = 0x0000000000000000000000000000000000000000`, and `value = amount` in wei |
| USDT (mainnet) | `token = 0x55d398326f99059fF775485246999027B3197955`, **18 decimals**, `value = 0` |
| Fiat label | `bytes3`: `INR` = `0x494e52`, `USD` = `0x555344`, `EUR` = `0x455552` |
| `fiatAmountMinor` | Paise or cents: ₹50 → `5000`, $2.00 → `200` |
| `memo` | UTF-8, ≤ 64 **bytes** (`""` for none) |
| Deadlines | Unix seconds. Escrow: now + 1 h … now + 90 d. Split: now + 1 h … now + 30 d |
| Names | Agent ID handles are bare (`chai`). The `.ai` suffix is presentation. Resolve with `resolveActiveProfile("chai.ai")` |
| USD values | `usdValueE8`: 8 decimals. `0` means the price was unavailable (not "free") |

### Name → address (Layer 2)

```bash
cast call $HUB "resolveActiveProfile(string)(address)" "chai.ai" --rpc-url bsc
# → 0x0 if chai has no Agent ID OR has not opted in. Never pay a 0x0 result.
```

### USDT two-step flow

Token payments pull funds with `transferFrom`, so the payer approves the hub once first:

```bash
# 1) approve (once; or approve the exact amount each time)
cast calldata "approve(address,uint256)" $HUB 2000000000000000000          # 2 USDT
# → send to the USDT contract, value 0
# 2) pay
cast calldata "payInstant(address,address,uint256,bytes3,uint256,string)" \
  $RECIPIENT 0x55d398326f99059fF775485246999027B3197955 2000000000000000000 0x555344 200 "lunch"
# → send to $HUB, value 0
```

Check an allowance with `cast call $USDT "allowance(address,address)(uint256)" $PAYER $HUB`.

### Agentic Wallet CLI (`baw`) in Developer Mode

Every hub call is one **{to, value, inputData}** transaction. Run it from the Agentic Wallet CLI in this exact
order:

**1. Check Developer Mode first.**

```bash
baw wallet settings --json
```

Continue only if `devMode.enabled == true`. If it is `false` or expired, enable it in the Binance App
(**Agentic Wallet management page → Settings → Developer Mode**), then run `baw wallet settings --json` again.

**2. Preview.** `--value` is always a decimal amount in **wei**: the token amount for native-coin calls, `0` for
USDT calls and views.

```bash
baw contract-call preview --binanceChainId 56 --from <SENDER> --to <HUB_ADDRESS> --value <WEI> --inputData <0xCALLDATA> --json
```

**3. Execute, but only if the preview succeeded and the user explicitly confirmed.** Never execute when the
preview fails or is intercepted.

```bash
baw contract-call execute --requestId <REQUEST_ID> --json
```

`<SENDER>` is the user's Agentic Wallet address and `<HUB_ADDRESS>` is `AgentPayHub` from `deployments/56.json`.
Layer 2's `GET /api/quote` returns this preview command ready to copy, with the fiat amount already converted.

#### 1-step native-coin flow: "Pay chai.ai ₹50" (example: 0.0001 native = 100000000000000 wei)

```bash
DATA=$(cast calldata "payInstant(address,address,uint256,bytes3,uint256,string)" \
  0x452286B4f914B86e19fD2bF8747e99ca74dD057D 0x0000000000000000000000000000000000000000 \
  100000000000000 0x494e52 5000 "chai")
# DATA = 0xcac56365000000000000000000000000452286b4f914b86e19fd2bf8747e99ca74dd057d000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000005af3107a4000494e520000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000138800000000000000000000000000000000000000000000000000000000000000c000000000000000000000000000000000000000000000000000000000000000046368616900000000000000000000000000000000000000000000000000000000

baw contract-call preview --binanceChainId 56 --from $ME --to $HUB --value 100000000000000 --inputData $DATA --json
baw contract-call execute --requestId <REQUEST_ID> --json     # only after the user says yes
```

#### 2-step USDT flow: approve, then call the hub (example: 2 USDT = 2000000000000000000)

```bash
USDT=0x55d398326f99059fF775485246999027B3197955

# Step 1: approve the hub to pull exactly 2 USDT. The transaction goes to the USDT contract, value 0
baw contract-call preview --binanceChainId 56 --from $ME --to $USDT --value 0 \
  --inputData $(cast calldata "approve(address,uint256)" $HUB 2000000000000000000) --json
baw contract-call execute --requestId <REQUEST_ID> --json

# Step 2: the hub call itself. The transaction goes to the hub, value 0
baw contract-call preview --binanceChainId 56 --from $ME --to $HUB --value 0 \
  --inputData $(cast calldata "payInstant(address,address,uint256,bytes3,uint256,string)" \
    $RECIPIENT $USDT 2000000000000000000 0x555344 200 "lunch") --json
baw contract-call execute --requestId <REQUEST_ID> --json
```

The same two steps apply to `createEscrow` and `paySplitShare` with USDT. Check the current allowance with
`cast call $USDT "allowance(address,address)(uint256)" $ME $HUB --rpc-url bsc`. If it already covers the amount,
skip step 1.

---

## Profile

### `activateProfile()`
Opt in to receiving instant payments and split shares. The handle is read **on-chain** from Agent ID; there is
no name parameter.
- **Caller:** Agent ID holder. Works while paused.
- **Reverts:** `NotAgentIdHolder(caller)`, `AlreadyActive()`
- **Events:** `ProfileActivated(user, nameHash)` (`nameHash = keccak256(bare handle)`), `UserFirstSeen` on a first action
- **Gas:** ~146k first time
```bash
cast calldata "activateProfile()"        # 0x9831e9e7
```

### `deactivateProfile()`
Opt out. The holder stops receiving new instant payments and split shares and disappears from
`resolveActiveProfile`. History and trust are kept.
- **Caller:** holder with an active profile. Works while paused.
- **Reverts:** `NotAgentIdHolder`, `NotActive()`
- **Events:** `ProfileDeactivated(user)`
```bash
cast calldata "deactivateProfile()"
```

## Instant pay

### `payInstant(address recipient, address token, uint256 amount, bytes3 fiatCurrency, uint256 fiatAmountMinor, string memo)` payable
Pays the recipient immediately. Funds go straight to the recipient. Does **not** change the trust score.
- **Caller:** holder. Blocked while paused.
- **Recipient:** holder with an active profile, ≠ caller.
- **Value:** `amount` for the native coin, `0` for USDT (approve first).
- **Reverts:** `NotAgentIdHolder`, `SelfPayment`, `RecipientNotHolder`, `ProfileNotActive`, `InvalidAmount`,
  `TokenNotAllowed`, `FiatNotAllowed`, `MemoTooLong`, `WrongMsgValue`, `TransferFailed`, `EnforcedPause`,
  ERC-20 allowance or balance errors.
- **Events:** `PaymentSent(payer, recipient, token, amount, fiatCurrency, fiatAmountMinor, usdValueE8, memo)`
- **Gas:** ~96k (median)
```bash
# "Pay chai.ai ₹50" as 0.0001 native coin
cast calldata "payInstant(address,address,uint256,bytes3,uint256,string)" \
  0x452286B4f914B86e19fD2bF8747e99ca74dD057D 0x0000000000000000000000000000000000000000 \
  100000000000000 0x494e52 5000 "chai"          # send with value 100000000000000
```

## Escrow ("pay on delivery")

### `createEscrow(address payee, address token, uint256 amount, uint64 deadline, bytes3 fiatCurrency, uint256 fiatAmountMinor, string memo) payable returns (uint256 id)`
Locks funds in the hub for the payee.
- **Caller:** holder. Blocked while paused. **Payee:** holder ≠ caller (an active profile is *not* required).
- **Value:** `amount` for native, `0` for USDT (approve first). The stored amount is what was actually received.
- **Reverts:** `NotAgentIdHolder`, `SelfPayment`, `RecipientNotHolder`, `InvalidAmount`, `TokenNotAllowed`,
  `FiatNotAllowed`, `MemoTooLong`, `InvalidDeadline`, `WrongMsgValue`, `EnforcedPause`
- **Events:** `EscrowCreated(id, payer, payee, token, amount, deadline, fiatCurrency, fiatAmountMinor, memo)`.
  Read `id` from the event or from `nextEscrowId() - 1` right after.
- **Gas:** ~198k
```bash
cast calldata "createEscrow(address,address,uint256,uint64,bytes3,uint256,string)" \
  $PAYEE 0x55d398326f99059fF775485246999027B3197955 10000000000000000000 1796000000 0x555344 1000 "logo design"
```

### `releaseEscrow(uint256 id)`
The payer confirms delivery and the payee is paid. On the payer's **first** release to this payee,
`uniqueTrustedPayers` goes up by 1 (the trust score).
- **Caller:** the escrow's payer (holder). **Works while paused and when the token is disallowed.**
- **Reverts:** `NotAgentIdHolder`, `EscrowNotOpen`, `NotPayer`, `TransferFailed`
- **Events:** `EscrowReleased(id, payee, newTrustScore)`
- **Gas:** ~145k
```bash
cast calldata "releaseEscrow(uint256)" 0     # 0xed653164…
```

### `cancelEscrowByPayee(uint256 id)`
The payee declines the job and the payer is refunded.
- **Caller:** the escrow's payee (holder). Works while paused.
- **Reverts:** `NotAgentIdHolder`, `EscrowNotOpen`, `NotPayee`, `TransferFailed`
- **Events:** `EscrowCancelled(id)`
```bash
cast calldata "cancelEscrowByPayee(uint256)" 0
```

### `refundExpiredEscrow(uint256 id)`
After `deadline`, any holder can trigger the refund. **Funds always go to the payer.**
- **Caller:** any Agent ID holder. Works while paused.
- **Reverts:** `NotAgentIdHolder`, `EscrowNotOpen`, `EscrowNotExpired` (`now <= deadline`), `TransferFailed`
- **Events:** `EscrowRefunded(id)`
```bash
cast calldata "refundExpiredEscrow(uint256)" 0
```

## Split bill

### `createSplitBill(address recipient, address token, uint256 shareAmount, uint16 totalShares, uint64 deadline, bytes3 fiatCurrency, uint256 fiatShareMinor, string memo) returns (uint256 id)`
"Split ₹400 between 4 friends" means `totalShares = 4` with each share worth ₹100 (`fiatShareMinor = 10000`).
The hub holds nothing.
- **Caller:** holder. Blocked while paused. **Recipient:** holder with an active profile (usually the caller).
- **Reverts:** `NotAgentIdHolder`, `RecipientNotHolder`, `ProfileNotActive`, `InvalidAmount`, `TokenNotAllowed`,
  `FiatNotAllowed`, `MemoTooLong`, `InvalidShares` (outside 2..50), `InvalidDeadline`, `EnforcedPause`
- **Events:** `SplitCreated(id, creator, recipient, token, shareAmount, totalShares, deadline, fiatCurrency, fiatShareMinor, memo)`
- **Gas:** ~167k
```bash
cast calldata "createSplitBill(address,address,uint256,uint16,uint64,bytes3,uint256,string)" \
  $ME 0x55d398326f99059fF775485246999027B3197955 1200000000000000000 4 1796000000 0x494e52 10000 "dinner"
```

### `paySplitShare(uint256 id)` payable
Pays one share. It is forwarded to the recipient immediately. The bill auto-closes when full.
- **Caller:** holder ≠ recipient who has not paid yet. Blocked while paused.
- **Value:** `shareAmount` for native, `0` for USDT (approve `shareAmount` first).
- **Reverts:** `NotAgentIdHolder`, `SplitNotOpen` (missing or closed), `SplitExpired`, `SplitFull`, `SelfPayment`,
  `AlreadyPaidShare`, `TokenNotAllowed` (token disallowed since creation), `ProfileNotActive` (recipient opted
  out), `WrongMsgValue`, `TransferFailed`, `EnforcedPause`
- **Events:** `SplitSharePaid(id, payer, sharesPaid, usdValueE8)`, plus `SplitClosed(id)` when the last share is paid
- **Gas:** ~169k
```bash
cast calldata "paySplitShare(uint256)" 0     # 0x59be450f…
```

### `closeSplitBill(uint256 id)`
The creator closes the bill early. No funds are held, so there is nothing to refund.
- **Caller:** creator (holder). **Reverts:** `NotAgentIdHolder`, `SplitNotOpen`, `NotCreator`. **Events:** `SplitClosed(id)`

## Views

| Function | Returns |
|---|---|
| `isAgentHolder(address)` | `bool` |
| `trustScore(address)` | `uint256`: unique payers who released an escrow to the account |
| `getProfile(address)` | `(bool active, uint32 activatedAt, uint32 paymentsReceived, uint32 paymentsSent, uint32 escrowsCompleted, uint32 uniqueTrustedPayers, bytes32 nameHash)` |
| `getEscrow(uint256)` | `(address payer, uint64 deadline, uint8 status, bytes3 fiatCurrency, address payee, address token, uint256 amount, uint256 fiatAmountMinor)`. Status: 0 None, 1 Open, 2 Released, 3 Refunded, 4 Cancelled |
| `getSplit(uint256)` | `(address creator, uint64 deadline, uint16 totalShares, uint16 sharesPaid, address recipient, bool closed, bytes3 fiatCurrency, address token, uint256 shareAmount, uint256 fiatShareMinor)` |
| `hasPaidShare(uint256 id, address)` / `hasReleasedTo(address payer, address payee)` | `bool` |
| `resolveActiveProfile(string handle)` | opted-in holder address, or `0x0` |
| `quoteUsdValueE8(address token, uint256 amount)` | `uint256` USD × 1e8 (0 if unavailable) |
| `stats()` | `(uniqueUsers, totalActions, totalUsdVolumeE8)`, the homepage counter |
| `volumeByToken(address)`, `totalEscrowed(address)`, `nextEscrowId()`, `nextSplitId()` | `uint256` |
| `allowedToken(address)`, `allowedFiat(bytes3)`, `maxStaleness()`, `paused()`, `owner()` | config |

```bash
cast call $HUB "stats()(uint256,uint256,uint256)" --rpc-url bsc
cast call $HUB "getProfile(address)((bool,uint32,uint32,uint32,uint32,uint32,bytes32))" $ADDR --rpc-url bsc
```

## Events for the receipt service and live counter

Index these: `PaymentSent`, `EscrowCreated`, `EscrowReleased`, `EscrowCancelled`, `EscrowRefunded`,
`SplitCreated`, `SplitSharePaid`, `SplitClosed`, `ProfileActivated`, `ProfileDeactivated`, `UserFirstSeen`.
Start at `deployBlock` in `deployments/<chainId>.json`. `UserFirstSeen.uniqueUsersTotal` is a monotonic counter,
so the homepage can tick from events alone.

## Admin (owner only)

`pause()`, `unpause()`, `setTokenAllowed(address,bool)`, `setFiatAllowed(bytes3,bool)`,
`setMaxStaleness(uint256)` (600–86400), plus `Ownable2Step` `transferOwnership` / `acceptOwnership` /
`renounceOwnership`. **Nothing else.** There is no function that moves funds.
