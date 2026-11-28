#!/usr/bin/env bash
# Anchorium Pulse: local ₹0 dev environment on Foundry Anvil (chainId 31337).
#
#   terminal 1:  anvil
#   terminal 2:  ./contracts/script/local-dev.sh
#
# Deploys MockAgentID, six 18-decimal mock tokens (USDT, USDC, BTC, SOL, NEAR, ETH), MockAggregator and AgentPayHub;
# allowlists the five extra tokens with the hub's existing setTokenAllowed; mints Agent IDs chai / priya / ravi /
# cloudnode / globalpass and a test balance of every token to Anvil accounts #0-#4; opts the three merchants
# (chai.ai, cloudnode.ai, globalpass.ai) in; writes contracts/deployments/31337.json, which the web app and the skill
# read in local mode. It never touches web/.env.local, and it refuses to run against any chain other than 31337.
set -euo pipefail

RPC_URL="${RPC_URL:-http://127.0.0.1:8545}"
# PUBLIC, well-known Anvil test key for account #0 (anvil's default mnemonic).
# LOCAL USE ONLY: never send real funds to it on any real network.
ANVIL_KEY="0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"

CONTRACTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_DIR="$(cd "$CONTRACTS_DIR/.." && pwd)"
WEB_DIR="$REPO_DIR/web"
OUT="$CONTRACTS_DIR/deployments/31337.json"

# Foundry is often not on PATH in a fresh shell.
if ! command -v forge >/dev/null 2>&1 && [[ -x "$HOME/.foundry/bin/forge" ]]; then
  export PATH="$HOME/.foundry/bin:$PATH"
fi
for bin in forge cast jq; do
  command -v "$bin" >/dev/null 2>&1 || { echo "✗ '$bin' not found. Install Foundry (https://getfoundry.sh) and jq."; exit 1; }
done

# 1) Anvil must be running, and it must really be Anvil.
if ! CHAIN_ID=$(cast chain-id --rpc-url "$RPC_URL" 2>/dev/null); then
  echo "✗ No node is answering at $RPC_URL."
  echo "  Start Anvil in another terminal first:   anvil"
  echo "  (if 'anvil' is not found: export PATH=\"\$HOME/.foundry/bin:\$PATH\")"
  exit 1
fi
if [[ "$CHAIN_ID" != "31337" ]]; then
  echo "✗ $RPC_URL reports chainId $CHAIN_ID, not Anvil (31337). Refusing to deploy."
  exit 1
fi

# 2) Seed the mock price feed with a live native/USD price when online ($600 fallback). Labels only.
PRICE_E8=$(curl -fsS -m 4 "https://api.coingecko.com/api/v3/simple/price?ids=binancecoin&vs_currencies=usd" 2>/dev/null \
  | jq -r '.binancecoin.usd // empty' 2>/dev/null | awk '{ printf "%.0f", $1 * 100000000 }') || true
if [[ -z "${PRICE_E8:-}" || "$PRICE_E8" == "0" ]]; then PRICE_E8=60000000000; PRICE_SRC="fallback"; else PRICE_SRC="live"; fi

# 3) Deploy everything in one script run.
cd "$CONTRACTS_DIR"
LOG="$(mktemp -t anchorium-local-dev.XXXXXX)"
echo "→ Deploying to Anvil at $RPC_URL ..."
if ! LOCAL_NATIVE_USD_PRICE_E8="$PRICE_E8" forge script script/LocalDev.s.sol:LocalDev \
  --rpc-url "$RPC_URL" --private-key "$ANVIL_KEY" --broadcast >"$LOG" 2>&1; then
  cat "$LOG"
  echo "✗ Deployment failed (full log above)."
  exit 1
fi
rm -f "$LOG"

# 4) Shape deployments/31337.json for the web app and the skill.
TMP="$(mktemp -t anchorium-json.XXXXXX)"
jq --arg rpc "$RPC_URL" '
  . + { rpcUrl: $rpc }
  | .tokens = ({ NATIVE: "0x0000000000000000000000000000000000000000", USDT: .usdt }
      + ([ range(0; .extraTokenSymbols | length) as $i | { key: .extraTokenSymbols[$i], value: .extraTokenAddresses[$i] } ]
         | from_entries))
  | .testAccounts = [ range(0; .testAccountAddresses | length) as $i
      | { index: $i, address: .testAccountAddresses[$i], handle: .testAccountHandles[$i] } ]
  | del(.testAccountAddresses, .testAccountHandles, .extraTokenSymbols, .extraTokenAddresses)' "$OUT" >"$TMP"
mv "$TMP" "$OUT"

HUB=$(jq -r .AgentPayHub "$OUT")
AGENT=$(jq -r .agentId "$OUT")
USDT=$(jq -r .usdt "$OUT")
FEED=$(jq -r .nativeUsdFeed "$OUT")

# 5) Opt the two extra merchants in. Anvil signs for its own unlocked dev accounts, so no key is involved.
for i in 3 4; do
  ADDR=$(jq -r ".testAccounts[$i].address" "$OUT")
  HANDLE=$(jq -r ".testAccounts[$i].handle" "$OUT")
  if ! cast send "$HUB" "activateProfile()" --from "$ADDR" --unlocked --rpc-url "$RPC_URL" >/dev/null 2>&1; then
    echo "✗ Couldn't activate $HANDLE.ai (Anvil #$i)."
    exit 1
  fi
  RESOLVED=$(cast call "$HUB" "resolveActiveProfile(string)(address)" "$HANDLE" --rpc-url "$RPC_URL")
  if [[ "$(echo "$RESOLVED" | tr '[:upper:]' '[:lower:]')" != "$(echo "$ADDR" | tr '[:upper:]' '[:lower:]')" ]]; then
    echo "✗ $HANDLE.ai didn't resolve to Anvil #$i after activation."
    exit 1
  fi
done

# 6) The web app reads deployments/31337.json directly in local mode; web/.env.local is left alone.
ENV_FILE="$WEB_DIR/.env.local"
ENV_NOTE=""
if [[ -f "$ENV_FILE" ]] && grep -q "anchorium-pulse local-dev" "$ENV_FILE" 2>/dev/null; then
  ENV_NOTE="
  Note: web/.env.local still holds an old auto-generated 'anchorium-pulse local-dev' block. It is ignored in local
        mode now (deployments/31337.json wins). Delete that block before you set NEXT_PUBLIC_CHAIN_MODE=mainnet."
fi

cat <<EOF

✓ Anchorium Pulse local stack is live on Anvil (chainId 31337, ₹0)
  AgentPayHub     $HUB
  MockAgentID     $AGENT
  Mock USDT       $USDT
  Mock coins      $(jq -r '.tokens | to_entries | map(select(.key != "NATIVE" and .key != "USDT")) | map("\(.key) \(.value)") | join("\n                  ")' "$OUT")
                  (all allowlisted on the hub with setTokenAllowed)
  MockAggregator  $FEED   (native/USD price: $PRICE_E8 e8, $PRICE_SRC)
  Test accounts   #0 chai.ai        0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266   merchant (profile active)
                  #1 priya.ai       0x70997970C51812dc3A010C7d01b50e0d17dc79C8   Peer Sponsor (holder)
                  #2 ravi.ai        0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC   holder, never opted in
                  #3 cloudnode.ai   0x90F79bf6EB2c4f870365E785982E1f101E93b906   merchant (profile active)
                  #4 globalpass.ai  0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65   merchant (profile active)
                  (each: 1 mock Agent ID, 10,000 mock USDT and USDC, 2 BTC, 500 SOL, 20,000 NEAR, 30 ETH,
                   plus Anvil's 10,000 native test coins)
  Wrote           $OUT$ENV_NOTE

Next: cd web && npm run dev      →  http://localhost:3000
EOF
