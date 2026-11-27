# Design notes: Anchorium Pulse Layer 1 (`AgentPayHub`)

## Step 0 findings: Agent ID on-chain interface

**Decision: Option A (on-chain verified), in a stricter form.** `activateProfile()` takes **no name at all**.
It reads the caller's handle straight from the Agent ID contract, so the hub never trusts a user-supplied string.

Investigated on 2026-11-27 against BSC mainnet `0x60b9262456de011f7d15a54cdd8c48baaa8b022f`:

| Finding | Evidence |
|---|---|
| Not a proxy: the runtime bytecode contains the full function dispatcher | `cast code` → direct selector table |
| `name()` = "SPACE ID Agent ID", `symbol()` = "AI"; `Ownable2Step` + EIP-712 `signer()` for registration | `cast call` |
| **`handleOf(address) → string`** returns the bare handle **without `.ai`** (e.g. `"987702607"`), or `""` for non-holders | `cast call handleOf(0x9fcC…ca19)` |
| **`ownerOfHandle(string) → address`** returns the holder of a bare handle, or `address(0)` | `ownerOfHandle("987702607")` → holder; `ownerOfHandle("987702607.ai")` → `0x0` |
| `tokenId == uint256(keccak256(bytes(handle)))` | mint log tokenId `0xe382…34dd` == `keccak256("987702607")` |
| Soulbound: `transferFrom` reverts with `"Soulbound"` | `cast call transferFrom … --from holder` |
| `balanceOf` is 0 or 1. **No burn function** exists in the selector table | `cast selectors` |
| Handle length bounds: `minLen() = 3`, `maxLen() = 20` | `cast call` |
| Holders seen in mint logs are plain EOAs (no code) | `cast code` on 3 holders |

The full selector table is: `register(string,uint256,bytes)`, `adminRegister(string,address)`, `handleOf(address)`,
`ownerOfHandle(string)`, `isValidHandle(string)`, `minLen/maxLen/setLengthBounds`, `signer/setSigner`,
`baseURI/uriSuffix/setURIParts/tokenURI`, standard ERC-721 views, and `Ownable2Step`.

### What we do with it

- `activateProfile()` → `handle = agentId.handleOf(msg.sender)`, stores `nameHash = keccak256(handle)` in the
  profile, emits `ProfileActivated(user, nameHash)`. If Agent ID ever returns `""` for a holder, the profile is
  still created (address-keyed, `nameHash = 0`). That is the Option B fallback, built in.
- `resolveActiveProfile(string handle)` → `agentId.ownerOfHandle(bare)`. It returns the address **only if that
  holder has an active profile**, and `address(0)` otherwise. It accepts `chai` or `chai.ai`. This is the opt-in
  directory Hard Rule 4 allows: a holder is findable only after they call `activateProfile()`, and becomes
  unfindable again after `deactivateProfile()`.
- Nobody can claim someone else's name: the name always comes from the soulbound token, never from the caller.

## Key design decisions

| Decision | Why |
|---|---|
| **No name parameter on `activateProfile`** | It is stricter than "verify the user's string": there is nothing to verify, so nothing to spoof. |
| **Holder gating on every user function, including escrow exits** (Hard Rule 2) | Agent ID is soulbound and has no burn, and the hub is not upgradeable. A payer or payee who held an ID at creation therefore always holds it, so gating exits can never trap funds. "Anyone may refund after expiry" becomes "any Agent ID holder may", and the funds still always go to the payer. |
| **Instant pay and split shares never touch the hub** | ERC-20s move with `transferFrom(payer → recipient)` directly. Native coin is forwarded in the same call. The hub has custody only for open escrows. |
| **Volume is counted on settlement** (instant pay, split share, escrow release), not on escrow creation | Refunded or cancelled escrows do not inflate the homepage counter. |
| **Escrow payee does not need an active profile; instant-pay and split recipients do** | An escrow is an explicit, address-level job agreement. Instant pay and split bills are "receive money" surfaces, so they follow the opt-in. |
| **Split bill pay-time checks**: token still allowlisted, recipient still opted in | Disallowing a token or opting out stops new money flowing. No funds are held, so nothing is trapped. |
| **Oracle via low-level `staticcall`** instead of `try/catch` | It behaves like try/catch and also survives a feed that returns malformed or short data, which `try` cannot catch. Stale (> `maxStaleness`), future-dated, ≤ 0 or failed reads give `usdValueE8 = 0`. The payment still succeeds. |
| **`maxStaleness` = 15 min on mainnet** (bounds 10 min to 24 h) | The mainnet feed updated every ~33 s when we measured it (heartbeat ≈ 60 s), so this leaves a ~15× margin. On testnet the feed updates far less often, so testnet uses 24 h. |
| **Testnet uses the real Chainlink testnet feed** (`0x2514…7526`), not a mock aggregator | Real moving prices make demos better. A frozen mock would go stale after 15 min. Local anvil still uses `MockAggregator`. |
| **`nativeUsdFeed` naming; no chain or exchange brand words in identifiers or strings** | Hard Rule 8. |
| **No `bytes3(0)` fiat code** | It keeps receipts meaningful. Callers always pass one of INR / USD / EUR (more can be allowlisted). |
| **`activatedAt` keeps the first activation time** across opt-out and opt-in | Account age is a trust signal and should not be resettable. |
| **No loops anywhere in the contract** | Gas is bounded on every path. |
| **Solidity 0.8.24, `evm_version = paris`, optimizer 200, OZ v5.1.0, forge-std v1.9.4** | Pinned for reproducible BscScan verification. |
