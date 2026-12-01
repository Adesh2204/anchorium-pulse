# Security: Anchorium Pulse Layer 1 (`AgentPayHub`)

## Trust model in one paragraph

The owner can **pause new activity**, **edit the token and fiat allowlists**, and **tune the oracle staleness
window** (bounded to 10 min–24 h). That is all. The owner has no function that moves, withdraws, freezes or
redirects user funds. There is no sweep, no rescue, no fee and no proxy. Pausing blocks only `payInstant`,
`createEscrow`, `createSplitBill` and `paySplitShare`. Release, cancel, refund and opt-out always work,
including after the owner renounces ownership while the hub is paused (tested).

## Threat model

| Threat | Mitigation | Test |
|---|---|---|
| Non-holder uses the hub | `onlyAgentHolder` on every state-changing user function; `_requireHolder` on recipients and payees | `Identity.t.sol` |
| Name spoofing ("I am chai.ai") | No name input at all: the handle is read from Agent ID via `handleOf(msg.sender)` | `Profile.t.sol`, fork test |
| Wallet-by-name directory | `resolveActiveProfile` returns only opted-in holders; opt-out hides them again | `test_resolve_onlyOptedIn` |
| Reentrancy | `nonReentrant` on every value-moving function; CEI; status set before the payout | invariant + unit |
| Double finalization | Every exit requires `status == Open` and sets a terminal status before the transfer | `test_release_reverts`, `test_cancel_reverts`, `test_refund_byThirdParty_fundsGoToPayer` |
| Refund redirection | `refundExpiredEscrow` always pays `e.payer`, whoever calls | `test_refund_byThirdParty_fundsGoToPayer` |
| `msg.value` confusion | Exactly `amount` for native, exactly `0` for tokens | `test_revert_wrongMsgValue_*` |
| Fee-on-transfer token breaks accounting | Escrow stores the balance delta actually received | `test_create_feeOnTransferUsesBalanceDelta` |
| Insolvency | Invariant: `balance == totalEscrowed[token]` for native and USDT, plus an independent ghost ledger | `Solvency.invariant.t.sol` (128 runs × 64 depth) |
| Oracle DoS | Low-level `staticcall`. Revert, malformed data, stale, future or ≤ 0 → `usdValueE8 = 0` and the payment proceeds | `test_oracle_*` (7 cases) |
| Trust-score farming | Only escrow **release** counts, only once per unique payer, and each person has one soulbound Agent ID. Instant pay never changes trust | `test_trust_*` |
| Pause traps funds | Exits are not `whenNotPaused`; disallowing a token never blocks exits | `test_pause_exitsStillWork`, `test_disallowedToken_exitsStillWork`, `test_renounceOwnership_cannotTrapFunds` |
| Accidental native transfer | `receive` / `fallback` revert | `test_directNativeTransferReverts` |
| Unbounded gas / griefing | No loops; memo ≤ 64 bytes; shares ≤ 50 | unit |

## Slither (v0.11.x, 102 detectors, `lib/`, `test/` and `script/` filtered)

**Re-run 2026-12-01 (Slither 0.11.x, Foundry v1.10.1):** 1 High, 3 Medium, 6 Low, 2 Informational. Every High and
Medium is a false positive, triaged below with a justification comment in the source. (Newer Slither versions print
them despite the inline `slither-disable` comments.)

| Detector | Severity | Location | Why it is a false positive |
|---|---|---|---|
| `arbitrary-send-eth` | High | `_sendNative` | `to` is never caller-chosen at payout time. It is the escrow's stored payer or payee, or an instant-pay / split recipient that passed the Agent ID and active-profile checks. |
| `incorrect-equality` | Medium | `onlyAgentHolder`, `_requireHolder` (`balanceOf == 0`) | Intended: a soulbound balance is exactly 0 or 1. |
| `incorrect-equality` | Medium | `_pullIntoEscrow` (`received == 0`) | Intended: reject a transfer that delivered nothing. |

Remaining, accepted (8 results):

| Detector | Severity | Why accepted |
|---|---|---|
| `timestamp` (6) | Low | Deadlines are hours to days long. Validator drift of a few seconds is irrelevant. |
| `low-level-calls` (2) | Informational | `call{value:}` with a success check for native sends. `staticcall` for the oracle is deliberate (see DESIGN_NOTES). |

Reproduce: `slither . --filter-paths "lib/|test/|script/"`

## Coverage

`forge coverage --no-match-path "test/fork/*"` → `AgentPayHub.sol`: **100% lines (227/227), 99.6% statements,
98.1% branches, 100% functions.** (Re-checked 2026-12-01: unchanged.) The fork suite adds 7 tests against the real
Agent ID, USDT and Chainlink contracts. They run only with `BSC_RPC_URL`, `FORK_AGENT_HOLDER` and
`FORK_AGENT_HOLDER_2` set (two real Agent ID holder addresses) and are skipped otherwise.

## Mainnet notes

- **Pause never traps escrow.** `pause()` blocks new instant payments, escrows and split shares. `releaseEscrow`,
  `cancelEscrowByPayee` and `refundExpiredEscrow` have no `whenNotPaused`, and an expired escrow can be refunded to
  its payer by any Agent ID holder, so funds can always leave.
- **External dependency (accepted, Medium).** Every exit calls `agentId.balanceOf(msg.sender)`. If the SPACE ID
  Agent ID contract were ever paused, upgraded or self-destructed so that `balanceOf` reverts, open escrows could not
  be released or refunded until it works again. We can't remove this without dropping the identity gate. Mitigation:
  keep escrows short and small during the beta (UI caps), and watch the Agent ID contract.
- **Owner.** The deployer wallet is the owner at deploy time. The contract uses `Ownable2Step`, so moving it to a
  safer wallet (e.g. a Safe multisig) takes two transactions and can't go to a mistyped address:
  1. Current owner: `cast send <HUB> "transferOwnership(address)" <NEW_OWNER> --account deployer --rpc-url bsc`
  2. New owner accepts: `cast send <HUB> "acceptOwnership()" --account <new> --rpc-url bsc` (from a Safe: a
     transaction calling `acceptOwnership()` on the hub).
  Until step 2, the old owner stays in control and `pendingOwner()` shows the new address.

## Known limitations

1. **No dispute arbitration.** The payer releases, the payee can cancel, and expiry refunds the payer. A payer
   who received the work can simply not release it and get refunded at expiry. Escrow protects the payer, not
   the payee. Trust scores are the social layer that discourages bad payers and payees.
2. **Fiat amounts are informational.** `fiatCurrency` and `fiatAmountMinor` are labels the caller supplies. The
   contract never converts or validates them against the on-chain amount. `usdValueE8` comes from Chainlink at
   execution time (or is 0).
3. **The trust score relies on one Agent ID per person.** The hub inherits Agent ID's sybil resistance. Friends
   can still raise each other's scores by releasing real escrows to each other. The score counts distinct
   paying identities, not quality.
4. **Push payments.** If a recipient is a contract that rejects the native coin, that payment reverts. For an
   escrow, the payee can cancel or the escrow expires to the payer. If both payer and payee reject native coin,
   a native escrow would be stuck. Agentic wallets are EOAs in practice (verified on mainnet holders), and USDT
   escrows are unaffected.
5. **Dependency on Agent ID behavior.** The hub assumes `balanceOf` stays 0 or 1 and that tokens are never
   burned. Both were verified on the deployed, non-upgradeable contract. If its owner ever used `adminRegister`
   maliciously, they could mint IDs, but they could not move funds held by the hub.
6. **Handles are case-sensitive** in `resolveActiveProfile`, matching Agent ID's own `ownerOfHandle`.
7. **`uint32` counters** cap at about 4.29 billion per profile, which is economically unreachable.
