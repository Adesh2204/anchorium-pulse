# Runbook

Start every incident here: `curl -s https://<domain>/api/health | jq`. The response looks like this:

```
ok            all green (200) or not (503)
rpc           ok / latestBlock / latencyMs / error     → the chain connection
hubDeployed   contract code found at NEXT_PUBLIC_HUB_ADDRESS
db            MongoDB ping
indexer       lastIndexedBlock / head / lagBlocks / error
missingConfig names of env vars that are not set
commit        the deployed git SHA (stamped by npm run deploy)
```

The team's read-only tool, run from `web/` with your own `.env.local`:
- `npm run launch -- report --chain 56`: real users, funnel and feedback;
- `npm run launch -- errors --chain 56`: the latest browser errors.

## The RPC dies or is slow

**Symptoms:** `rpc.ok: false`, or the banner "Can't reach the network right now". Quotes fail with 503.

1. The app already fails over. Browser and server both use a viem `fallback` transport, in this order: `NEXT_PUBLIC_RPC_URL`, then publicnode, then drpc, then the bnbchain dataseed. If every endpoint is down, it's a chain-wide or network problem, so wait and watch https://bscscan.com.
2. If one provider is flaky, set `NEXT_PUBLIC_RPC_URL` in `web/wrangler.jsonc` to a healthy one (for example a keyed endpoint restricted to our domain), then redeploy (`cd web && npm run deploy`). `NEXT_PUBLIC_*` values are baked into the browser bundle.
3. **Indexer stuck with `getLogs` errors:** the chunk size halves automatically, down to 100 blocks. If it stays stuck, the provider limits `eth_getLogs`. Put a provider that supports it first.

## The backend (API routes) crashes

**Symptoms:** 500s, or `ok: false` with `db.error`.

1. Run `cd web && npx wrangler tail` (or Cloudflare dashboard → Workers → anchorium-pulse → Logs) and filter by `/api/`. Every route logs a short tag (`[api/quote]`, `[api/feedback]`). Connection strings are never logged.
2. If `db.ok` is false:
   - Atlas → Network Access must include `0.0.0.0/0`.
   - Check that the cluster isn't paused and the user's password hasn't changed.
   - Payments keep working without the DB, because they are wallet → chain. Only receipts, feedback, stats and the testers wall degrade.
3. **Bad deploy:** `npx wrangler deployments list`, then `npx wrangler rollback <version-id>` of the last good one (instant rollback).
4. **Indexer lag:** the UptimeRobot ping on `/api/health` every 5 minutes advances the indexer. If the monitor shows gaps, re-enable it.

## A transaction is stuck or a user says "my payment didn't arrive"

1. Ask for the tx hash. Never ask for a seed phrase, key or screenshot of their wallet.
2. Open `https://bscscan.com/tx/<hash>`:
   - **Pending:** BSC confirms in about a second. A long pending usually means a very low gas price or a nonce gap in their wallet. In MetaMask or Trust Wallet, use "Speed up" or "Cancel". With an Agentic Wallet, `baw` has a speed-up / cancel command (see the official skill's `speedup-cancel` reference).
   - **Failed (reverted):** the reason is on BscScan. The common ones, with our in-app wording:
     - `ProfileNotActive`: "This person hasn't turned on payments yet. Send them your invite link."
     - `NotAgentIdHolder` / `RecipientNotHolder`: one side has no Agent ID → `/start`.
     - `ERC20InsufficientAllowance`: the USDT approve step didn't land, so run the payment again (approve, then pay).
     - `EnforcedPause`: the owner paused new payments. Escrow exits still work.
   - **Success:** the money went straight to the recipient. The contract never holds instant payments or split shares. The receipt page is `https://<domain>/receipt?tx=<hash>`.
3. **Escrow:** the funds sit in the contract until release, cancel, or refund after the deadline. `https://<domain>/escrow/<id>` shows the state and the one action each party can take. After the deadline, anyone with an Agent ID can trigger the refund, and the money always goes back to the payer.

## Emergency: pause new payments

Only the owner (the deployer keystore) can do this, and a human signs. Pausing blocks new payments, escrows and splits.
Escrow exits and opt-out keep working, and no function can move or freeze user funds.

```bash
cast send <HUB> "pause()" --rpc-url bsc --account deployer
cast send <HUB> "unpause()" --rpc-url bsc --account deployer
```

## Someone asks to be removed from the testers wall

`npm run launch -- remove <name>.ai --chain 56`. The change shows on the site within a minute (cache).

## Analytics privacy check

The `funnel` collection stores the event name, wallet address (if connected), a random browser id, the invite ref and
the path. There is no IP, user agent or cookie. To delete one wallet's data on request:
`db.funnel.deleteMany({address: "<lowercase address>"})` and `db.feedback.deleteMany({address: "<lowercase address>"})` in Atlas.
