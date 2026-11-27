# Anchorium Pulse — Layer 1: the `AgentPayHub` contract

**Anchorium Pulse** is an AI-native payment and escrow protocol on BSC. This folder is its on-chain core (Layer 1),
the `AgentPayHub` smart contract. People and their AI agents pay **human-readable Agent ID names** (`chai.ai`) in
the native gas token or USDT, with a fiat receipt (₹ / $ / €) attached:

- **Instant pay**: "Pay chai.ai ₹50". Money goes straight to the recipient with an on-chain receipt.
- **Escrow, or pay on delivery**: lock funds for an agent's task. You release them when it's done, the payee
  cancels, or you're refunded after the deadline.
- **Split bill**: "Split ₹400 between 4 friends". Each share goes straight to whoever paid the bill.
- **Reputation**: a trust score that can't be faked. It counts the *unique* Agent ID holders who released an
  escrow to you.

It has no fees, no yield, no proxy and no admin access to funds. MIT-licensed.

## Deployed contracts

| Network | AgentPayHub | Verified |
|---|---|---|
| BSC mainnet (56) | _pending: see `deployments/56.json` after deploy_ | _BscScan link_ |
| BSC testnet (97) | _pending: see `deployments/97.json` after deploy_ | _BscScan link_ |

**Mainnet smoke test** (from a real Agent ID wallet):

| Step | Tx |
|---|---|
| `activateProfile()` | _tx hash_ |
| `payInstant` ~₹1 native | _tx hash_ |
| `createEscrow` (tiny) | _tx hash_ |
| `releaseEscrow` | _tx hash_ |

## How Agent ID is used

Agent ID is SPACE ID's soulbound ERC-721 (`0x60b9…022f`): one `name.ai` per person, non-transferable. Anchorium
Pulse builds everything on it:

1. **Identity gate.** Every state-changing user function checks `agentId.balanceOf(msg.sender) > 0`, and every
   recipient or payee must hold one too. Without an Agent ID, you can't use the hub.
2. **Your name comes from Agent ID, not from you.** `activateProfile()` takes no arguments. It reads your handle
   on-chain with `agentId.handleOf(msg.sender)` and binds `keccak256(handle)` to your profile. Nobody can claim
   `chai.ai` unless they own the `chai` Agent ID.
3. **Opt-in name resolution, not a directory.** `resolveActiveProfile("chai.ai")` uses
   `agentId.ownerOfHandle("chai")`, and it returns the address only if that holder has opted in. Opt out, and
   you disappear again.
4. **Sybil-resistant trust.** Agent IDs are soulbound and limited to one per person, so "number of unique holders
   who released an escrow to you" is a reputation that can't be farmed with fresh wallets. Instant payments never
   raise it.

The exact Agent ID interface was confirmed on mainnet before any code was written. See
[docs/DESIGN_NOTES.md](docs/DESIGN_NOTES.md).

## Safety at a glance

- Instant pay and split shares are **forwarded immediately**. The hub holds funds only for open escrows, and
  `balance == totalEscrowed[token]` is enforced by an invariant test.
- The owner can **pause new activity** and edit allowlists. **Release, cancel, refund and opt-out always work**,
  even while paused, even after ownership is renounced.
- `nonReentrant` and checks-effects-interactions everywhere, `SafeERC20`, exact `msg.value` checks, no loops.
- The Chainlink oracle **can never block a payment**. If the price is stale or broken, the receipt shows
  `usdValueE8 = 0`.
- Slither reports **0 High / 0 Medium**. Coverage is **100% of lines**. Details in [docs/SECURITY.md](docs/SECURITY.md).

## Docs

- [docs/CONTRACT_INTERFACE.md](docs/CONTRACT_INTERFACE.md): every function, its reverts, events and `cast calldata`
  examples, plus the USDT approve flow and the Agentic Wallet `baw contract-call` preview → execute sequence. This
  is the hand-off to Layers 2–4.
- [docs/DESIGN_NOTES.md](docs/DESIGN_NOTES.md): Agent ID findings and design decisions.
- [docs/SECURITY.md](docs/SECURITY.md): threat model, Slither results, known limitations.
- [abi/AgentPayHub.json](abi/AgentPayHub.json): the ABI.

## Build and test

Requires [Foundry](https://getfoundry.sh).

```bash
git clone --recurse-submodules <repo> && cd <repo>/contracts
cp .env.example .env            # add BSC_RPC_URL + two FORK_AGENT_HOLDER addresses for the fork test
forge build
forge test -vvv                 # unit + fuzz + invariant + mainnet fork (fork is skipped without .env)
forge coverage --no-match-path "test/fork/*" --report summary
forge snapshot --no-match-path "test/fork/*" --check   # gas regression vs committed .gas-snapshot
slither . --filter-paths "lib/|test/|script/"
```

| Suite | Tests |
|---|---|
| `test/unit/*` | 81 unit + fuzz tests: Identity, Profile, InstantPay, Escrow, Split, Admin |
| `test/invariant/Solvency.invariant.t.sol` | 2 invariants × 128 runs × depth 64 |
| `test/fork/MainnetFork.t.sol` | 7 tests against the real Agent ID, USDT and Chainlink |

## Local ₹0 dev chain (Anvil)

No real money and no keys of your own: everything runs against Foundry's local Anvil chain (chainId 31337).

```bash
anvil                                   # terminal 1
./script/local-dev.sh                   # terminal 2 (from contracts/)
```

`local-dev.sh` refuses to run against anything except chainId 31337. It deploys `MockAgentID`, a mock 18-decimal
USDT, `MockAggregator` (seeded with a live price when online, $600 otherwise) and `AgentPayHub`, using Anvil's
**public** account #0 test key. It then mints Agent IDs `chai`, `priya` and `ravi` plus 10,000 mock USDT to Anvil
accounts #0, #1 and #2, and activates chai.ai's profile as the Guest Checkout Demo Merchant. priya.ai is the peer
sponsor and ravi.ai never opts in. It writes `deployments/31337.json`, which the web app reads directly, and leaves
`../web/.env.local` alone. Fresh Anvil runs always produce the same addresses.

## Deploy

```bash
cast wallet import deployer --interactive     # once; the key never touches .env or the repo

# Testnet: mock Agent ID + test USD + real Chainlink testnet feed; mints mock IDs to your team
TESTNET_MINT_TO=0xA..,0xB.. TESTNET_MINT_HANDLES=chai,ravi \
forge script script/Deploy.s.sol --rpc-url bsc_testnet --account deployer --broadcast --verify
./script/record-deployment.sh 97

# Mainnet: real Agent ID, USDT and Chainlink. No mocks
forge script script/Deploy.s.sol --rpc-url bsc --account deployer --broadcast --verify
./script/record-deployment.sh 56
```

Verification uses the Etherscan V2 multichain API (`ETHERSCAN_API_KEY`, chainid 56/97), configured in
`foundry.toml`. If `--verify` fails during the script, run it afterwards:

```bash
forge verify-contract <HUB> src/AgentPayHub.sol:AgentPayHub --chain 56 --watch \
  --constructor-args $(cast abi-encode "constructor(address,address,address,uint256)" \
    0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F 0x55d398326f99059fF775485246999027B3197955 \
    0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE 900)
```

## License

MIT
