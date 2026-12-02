# Fork rehearsal: every launch flow through the real UI (2026-12-02)

AgentPayHub deployed with the real `script/Deploy.s.sol` (preflight included) to a **local fork of BNB Smart Chain
mainnet** (chain id 56, Anvil), at `0xEfc062d6393344322EB55611301c051F8628321c`, block 136992384. The app ran with `web/wrangler.fork.jsonc`
(`set-hub.mjs --local`). Three **real** mainnet Agent ID holders were impersonated (Anvil accepts their transactions
without keys); their .ai names are masked as holder-a / holder-b / holder-c, and their addresses are not recorded here.
Each browser used an injected EIP-1193 test wallet. **No real money moved: these transaction hashes exist only on the fork.**

Command: `node scripts/fork-e2e.mjs --holders <A>,<B>,<C> --out docs/evidence/fork` (see docs/LAUNCH_DAY.md).

**Result: 18/18 passed, 0 browser console errors, 49 hub events.**

| | Flow | Detail |
|---|---|---|
| PASS | activate profile (A) | already active |
| PASS | activate profile (B) | already active |
| PASS | instant pay ₹10 in BNB (B → A) | paymentsReceived 12 → 13 |
| PASS | instant pay ₹10 in USDT (B → A) | paymentsReceived 13 → 14 |
| PASS | escrow create (B locks ₹10 for A) | escrow #5 |
| PASS | escrow release (B → A) | trust score of A: 2 |
| PASS | split create (A, ₹20 for 2 people) | split #2 |
| PASS | split share paid (B) | shares paid 1/2 |
| PASS | split share paid (C) | shares paid 2/2, split closed itself |
| PASS | payment link create (A, ₹15) | /l/sh86p8x4qf |
| PASS | payment link paid with a wallet (B) | paidCount 1 |
| PASS | UPI IDs saved (A for direct UPI, C as sponsor) | test UPI IDs on the local database only |
| PASS | sponsor opt-in (C accepts the terms) |  |
| PASS | guest order placed without a wallet | G4FHN4QP |
| PASS | sponsor accepts and locks USDT escrow (C) | escrow #6 |
| PASS | guest pays the sponsor by UPI and sends the reference | PAYMENT_REPORTED |
| PASS | sponsor releases to the seller (C → A) | A escrowsCompleted 6 → 7 |
| PASS | dashboard stats show real on-chain numbers | on-chain actions 36, public actions 34, real users 3 |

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
| PaymentSent | 11 | `0x8eecb967548d1894d341f93e2bc72fcb77f886f8d52d7ededbc26ed89f81d92c` |
| EscrowCreated | 7 | `0x49255a94f0c8e4920af5688a09f1ae4e8b6abfbbda3052f24f37e93070362e0c` |
| EscrowReleased | 7 | `0x082b27bd2a278987e01f8dba5f9426aef2066ef8290a688e72261af656caf319` |
| SplitCreated | 3 | `0x3b5b57b3cb1e49f8d0bab79c3b49952085467d583926db266e08be3225ed503d` |
| SplitSharePaid | 6 | `0x6bc40c1d9ce98e44aadbddc2a9fa7bf27042dd1454c445e9f48046cb7783d4ff` |
| SplitClosed | 3 | `0x6bc40c1d9ce98e44aadbddc2a9fa7bf27042dd1454c445e9f48046cb7783d4ff` |

Full event list with masked addresses: `fork-run.json`. Screenshots: `*.png` (1440 px).
