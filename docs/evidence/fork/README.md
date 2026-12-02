# Fork rehearsal: every launch flow through the real UI (2026-12-02)

AgentPayHub deployed with the real `script/Deploy.s.sol` (preflight included) to a **local fork of BNB Smart Chain
mainnet** (chain id 56, Anvil), at `0xEfc062d6393344322EB55611301c051F8628321c`, block 136992384. The app ran with `web/wrangler.fork.jsonc`
(`set-hub.mjs --local`). Three **real** mainnet Agent ID holders were impersonated (Anvil accepts their transactions
without keys); their .ai names are masked as holder-a / holder-b / holder-c, and their addresses are not recorded here.
Each browser used an injected EIP-1193 test wallet. The last five steps use no browser wallet and no wallet sign-in at all: the Agentic Wallet path (a Google sign-in creates the link; the sponsor locks with a raw contract call, as `baw contract-call execute` sends it, and reports the escrow). **No real money moved: these transaction hashes exist only on the fork.**

Command: `node scripts/fork-e2e.mjs --holders <A>,<B>,<C> --out docs/evidence/fork` (see docs/LAUNCH_DAY.md).

**Result: 23/23 passed, 0 browser console errors, 73 hub events.**

| | Flow | Detail |
|---|---|---|
| PASS | activate profile (A) | already active |
| PASS | activate profile (B) | already active |
| PASS | instant pay ₹10 in BNB (B → A) | paymentsReceived 22 → 23 |
| PASS | instant pay ₹10 in USDT (B → A) | paymentsReceived 23 → 24 |
| PASS | escrow create (B locks ₹10 for A) | escrow #10 |
| PASS | escrow release (B → A) | trust score of A: 2 |
| PASS | split create (A, ₹20 for 2 people) | split #4 |
| PASS | split share paid (B) | shares paid 1/2 |
| PASS | split share paid (C) | shares paid 2/2, split closed itself |
| PASS | payment link create (A, ₹15) | /l/ckx2nrvbe4 |
| PASS | payment link paid with a wallet (B) | paidCount 1 |
| PASS | UPI ID saved by A (direct UPI tab) | test UPI IDs on the local database only |
| PASS | sponsor desk: C accepts the terms and saves wallet + UPI details |  |
| PASS | guest order placed without a wallet | GAGZV4ZA |
| PASS | sponsor accepts and locks USDT escrow (C) | escrow #11 |
| PASS | guest pays the sponsor by UPI and sends the reference | PAYMENT_REPORTED |
| PASS | sponsor releases to the seller (C → A) | A escrowsCompleted 10 → 11 |
| PASS | payment link created from a Google sign-in (to holder A) | /l/9rqauz5yx5 |
| PASS | guest order on that link (API, no wallet) | GHKDJ76K |
| PASS | agent sponsor (B) locks BNB escrow with a raw contract call, memo commits to its UPI ID | 0xf5fe8d94dafc11e7037f7a39edff7a4b443ef0e5e9c5d8b257072ee8ce6e54a2 |
| PASS | front-running refused: the same escrow reported with someone else's UPI ID | Escrow #12 was locked for a different UPI ID. Use exactly the UPI ID you put in the escrow memo. |
| PASS | agent sponsor reports the escrow with no session; the guest sees B's UPI ID | escrow #12; reporter gets the public view only (status ESCROW_LOCKED) |
| PASS | dashboard stats show real on-chain numbers | on-chain actions 58, public actions 55, real users 3 |

Profiles show "already active" because earlier runs on the same fork activated them (ProfileActivated below).

## Hub events on the fork (count, last tx hash)

| Event | Count | Last tx (fork only) |
|---|---:|---|
| OwnershipTransferred | 1 | `0x2ba097a719f2752a744c88c426dc787aa22d436e48b9415c01acb9087ee62e50` |
| MaxStalenessUpdated | 1 | `0x2ba097a719f2752a744c88c426dc787aa22d436e48b9415c01acb9087ee62e50` |
| TokenAllowed | 2 | `0x2ba097a719f2752a744c88c426dc787aa22d436e48b9415c01acb9087ee62e50` |
| FiatAllowed | 3 | `0x2ba097a719f2752a744c88c426dc787aa22d436e48b9415c01acb9087ee62e50` |
| UserFirstSeen | 3 | `0x14414715d196665fa4b4c76d1ffea08c427098b6600d4f2eec2582b4cafe9d25` |
| ProfileActivated | 2 | `0x64263c18b35c3bdeb671ba528c63dd654bc21456c5f0d5122af43b46e1c076bf` |
| PaymentSent | 17 | `0x2dec9839fd32109f19e74267a6190a8835191cea006a50174f114a0b28b4d6cb` |
| EscrowCreated | 13 | `0xf5fe8d94dafc11e7037f7a39edff7a4b443ef0e5e9c5d8b257072ee8ce6e54a2` |
| EscrowReleased | 11 | `0x80a64763fdf280ed8cf1514f0feffeca4586747eb9ec5de5f2a49b7c0a206e5d` |
| SplitCreated | 5 | `0x304f26039474990e643272b6a8ecd9346398a5a1bee90d7443c91a15737b89df` |
| SplitSharePaid | 10 | `0xfcfe5866e2ffbf1bb4ca68d6c15c30ebe154bbb3adabf8a1643fda57290c3b17` |
| SplitClosed | 5 | `0xfcfe5866e2ffbf1bb4ca68d6c15c30ebe154bbb3adabf8a1643fda57290c3b17` |

Full event list with masked addresses: `fork-run.json`. Screenshots: `*.png` (1440 px).
