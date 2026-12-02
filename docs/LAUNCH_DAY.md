# Launch day: AgentPayHub on BNB Smart Chain, then the app, in one pass

Everything here is copy-paste. Only **you** sign: the deployer key stays in your Foundry keystore and is never typed
into a chat, a file or this repo. Total cost at 0.05 gwei: about **0.00026 BNB (≈ ₹13)** for the contract; BscScan
verification is free.

| Step | What | Who | Time |
|---|---|---|---|
| 0 | One-time setup (Foundry keystore, `.env`) | you | 5 min |
| 1 | Dry run + cost | you | 2 min |
| 2 | Fund the deployer wallet | you | 2 min |
| 3 | Broadcast + verify on BscScan | you | 3 min |
| 4 | `set-hub.mjs`: config, build, deploy, health | you | 4 min |
| 5 | Smoke test in the live app | you + one friend with an Agent ID | 15 min |

The whole flow was rehearsed on a local fork of mainnet on 2026-12-02 (see "Rehearse on a fork" below):
18/18 UI flows passed, evidence in `docs/evidence/fork/`.

## 0. One-time setup

```bash
curl -L https://foundry.paradigm.xyz | bash && foundryup          # Foundry, if not installed
cast wallet import deployer --interactive                        # paste the deployer key HERE, in your own terminal only
cast wallet address --account deployer                           # prints <DEPLOYER_ADDRESS>
cd contracts && cp .env.example .env                             # then edit .env:
#   BSC_RPC_URL=https://bsc-rpc.publicnode.com
#   ETHERSCAN_API_KEY=<your Etherscan V2 key>   (etherscan.io → API keys; one key covers BscScan, chainid 56)
```

Use a fresh wallet as the deployer; it becomes the hub `owner` (pause, allowlist coins). Never reuse a wallet whose
key was ever pasted anywhere.

## 1. Dry run (sends nothing) and the exact cost

```bash
cd contracts
set -a; . ./.env; set +a
forge script script/Deploy.s.sol --rpc-url bsc --account deployer --sender <DEPLOYER_ADDRESS>
node ../scripts/deploy-cost.mjs          # live gas price → cost in BNB and ₹, and the amount to fund (+50 %)
```

The dry run runs `preflight()` against live mainnet: Agent ID, USDT (18 decimals) and the Chainlink BNB/USD feed must
exist and be fresh. It must end with `dry run: deployments file not written` and print an `AgentPayHub:` address.
If any `preflight:` line fails, **stop** and send me the message.

## 2. Fund the deployer

Send the "fund deployer" amount printed by `deploy-cost.mjs` (about 0.0004 BNB) to `<DEPLOYER_ADDRESS>` on
**BNB Smart Chain (BEP-20)** from your Binance wallet. Check: `cast balance <DEPLOYER_ADDRESS> --rpc-url bsc --ether`.

## 3. Broadcast and verify

```bash
forge script script/Deploy.s.sol --rpc-url bsc --account deployer --sender <DEPLOYER_ADDRESS> \
  --broadcast --verify --chain 56 --etherscan-api-key "$ETHERSCAN_API_KEY"
./script/record-deployment.sh 56          # adds deployTxHash + deployBlock to deployments/56.json, exports the ABI
```

If verification times out, run it on its own (safe to repeat):

```bash
forge verify-contract <HUB_ADDRESS> src/AgentPayHub.sol:AgentPayHub --chain 56 --watch \
  --etherscan-api-key "$ETHERSCAN_API_KEY" \
  --constructor-args $(cast abi-encode "constructor(address,address,address,uint256)" \
    0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F 0x55d398326f99059fF775485246999027B3197955 \
    0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE 900)
```

Open `https://bscscan.com/address/<HUB_ADDRESS>#code`: it must show the green "Contract Source Code Verified" tick.
The hackathon requires verified, open-source contracts.

## 4. Point the app at the hub (one command)

```bash
cd ..                                       # repo root
cd web && npx wrangler whoami && cd ..      # must show the Cloudflare account that owns the anchorium-pulse Worker
node scripts/set-hub.mjs contracts/deployments/56.json
```

`set-hub.mjs` checks the hub on-chain (code, official Agent ID / USDT / Chainlink wiring, not paused, USDT allowed),
writes `NEXT_PUBLIC_HUB_ADDRESS` and `NEXT_PUBLIC_DEPLOY_BLOCK` into `web/wrangler.jsonc`, builds and deploys, then
waits for `/api/health` to report `launched: true, hubDeployed: true`. It exits non-zero on any problem.
Every "Payments open very soon" button becomes Pay / Lock / Split / Accept. No code change.

Then commit the launch:

```bash
git checkout -b chore/launch && git add contracts/deployments/56.json contracts/abi contracts/broadcast/Deploy.s.sol/56 web/wrangler.jsonc
git commit -m "chore: launch AgentPayHub on BSC mainnet" && git push -u origin chore/launch   # open + merge the PR
```

## 5. Smoke test (real money, tiny amounts)

You need one friend with an Agent ID (or a second Agent ID wallet of your own). Write every tx hash into the README's
"Smoke-test transactions" table.

1. **Activate profile:** Profile → Connect wallet → *Activate profile* (moves no funds). Friend does the same.
2. **₹10 in BNB:** open `/pay/<friend>.ai` → BNB → 10 → *Pay ₹10*. Check the receipt opens and BscScan shows `PaymentSent`.
3. **₹10 in USDT:** same page → USDT → *Approve, then pay ₹10* (two wallet prompts: exact approve, then pay).
4. **2-person split:** Dashboard → Split Bill → total ₹20, 2 people → *Create split & get link*. You and your friend each
   open the link and *Pay My Share*. The split closes itself at 2/2.
5. **Escrow create → release:** Dashboard → Smart Escrow → payee `<friend>.ai`, ₹10 → *Lock ₹10 in escrow*. Open
   `/escrow/<id>` → *Release to the payee*. Your friend's trust score goes up by 1.
6. **Payment link:** Orders → Request money ₹15 → *Create payment link* → friend opens it → Wallet → *Pay ₹15*.
   The link shows "paid 1 time".
7. **Guest order with a sponsor:** your friend adds a UPI ID on Profile and turns on sponsoring on the Sponsor Desk.
   You open your link in a private window → *No wallet* → *Pay without a wallet*. Friend: Sponsor Desk → *Accept* →
   *Approve, then lock escrow*. You pay the friend ₹15 by UPI from the order page and enter the UTR. Friend checks
   their bank → *The money is in my bank: release*. The order page says "Done".
8. `curl -s https://anchorium-pulse.anchorium-pulse-web.workers.dev/api/stats` shows the actions (team wallets in
   `TEAM_WALLETS` are excluded from the public numbers).

## If something goes wrong

- **App:** roll back to the previous version: `cd web && npx wrangler rollback <VERSION_ID>` (IDs: `npx wrangler deployments list`).
- **Contract:** the owner can pause new payments: `cast send <HUB_ADDRESS> "pause()" --account deployer --rpc-url bsc`.
  Releases, refunds and profile changes keep working while paused, so nobody's money gets stuck.

## Rehearse on a fork (no money, no keys)

```bash
anvil --fork-url https://bsc-rpc.publicnode.com --block-time 1                       # terminal 1
cd contracts && DEPLOYMENTS_OUT=deployments/fork-56.json forge script script/Deploy.s.sol \
  --rpc-url http://127.0.0.1:8545 --broadcast --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
# add deployTxHash/deployBlock to deployments/fork-56.json (see record-deployment.sh), and move broadcast/Deploy.s.sol/56
# aside so it is never mistaken for the real deployment
cd ../web && cp wrangler.jsonc wrangler.fork.jsonc     # gitignored; in it set:
#   "NEXT_PUBLIC_RPC_URL": "http://127.0.0.1:8545"   (a localhost RPC = no fallback to the real chain)
#   "NEXT_PUBLIC_SITE_URL": "http://127.0.0.1:8787"
printf 'AUTH_SECRET=%s\n' "$(openssl rand -hex 32)" > .dev.vars && npx wrangler d1 migrations apply anchorium-pulse --local
cd .. && node scripts/set-hub.mjs contracts/deployments/fork-56.json --config web/wrangler.fork.jsonc --local
PLAYWRIGHT_CORE=<path>/node_modules/playwright-core node scripts/fork-e2e.mjs --holders <A>,<B>,<C>
```

`<A>,<B>,<C>` are three real Agent ID holders on mainnet (any recent `Transfer` from 0x0 on the Agent ID contract).
The fork impersonates them; their names are masked as holder-a/b/c in the screenshots.
