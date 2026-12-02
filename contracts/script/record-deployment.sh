#!/usr/bin/env bash
# Adds the AgentPayHub deploy tx hash and block number from Foundry's broadcast log to
# deployments/<chainId>.json, and exports the ABI to abi/AgentPayHub.json.
# Usage: ./script/record-deployment.sh 97   (or 56)
set -euo pipefail
cd "$(dirname "$0")/.."

CHAIN_ID="${1:?usage: record-deployment.sh <chainId>}"
SCRIPT="Deploy.s.sol"; [[ "$CHAIN_ID" == "56" ]] || SCRIPT="DeployDev.s.sol"
RUN="broadcast/${SCRIPT}/${CHAIN_ID}/run-latest.json"
OUT="deployments/${CHAIN_ID}.json"
[[ -f "$RUN" ]] || { echo "missing $RUN (did you --broadcast?)"; exit 1; }
[[ -f "$OUT" ]] || { echo "missing $OUT"; exit 1; }

TX_HASH=$(jq -r '[.transactions[] | select(.contractName=="AgentPayHub" and .transactionType=="CREATE")][0].hash' "$RUN")
RECEIPT_BLOCK_HEX=$(jq -r --arg h "$TX_HASH" '[.receipts[] | select(.transactionHash==$h)][0].blockNumber' "$RUN")
BLOCK=$((RECEIPT_BLOCK_HEX))

jq --arg tx "$TX_HASH" --argjson b "$BLOCK" '. + {deployTxHash: $tx, deployBlock: $b}' "$OUT" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"
echo "Recorded tx $TX_HASH at block $BLOCK in $OUT"

mkdir -p abi
forge inspect AgentPayHub abi --json > abi/AgentPayHub.json
echo "Exported abi/AgentPayHub.json"
