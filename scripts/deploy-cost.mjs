#!/usr/bin/env node
/**
 * What the AgentPayHub deploy costs right now, and how much BNB to send to the deployer wallet (+50 %).
 *
 *   node scripts/deploy-cost.mjs [gasUnits]     (default 5,101,098: the gas Deploy.s.sol used on a mainnet fork)
 *
 * Reads the live BSC gas price, the Chainlink BNB/USD price and the USD→INR rate. Read-only, needs no keys.
 */
import { createRequire } from "node:module";

const require = createRequire(new URL("../web/package.json", import.meta.url));
const { createPublicClient, http, parseAbi, formatEther } = require("viem");

const gas = BigInt(process.argv[2] ?? "5101098");
const client = createPublicClient({ transport: http(process.env.BSC_RPC_URL ?? "https://bsc-rpc.publicnode.com") });
const [gasPrice, answer] = await Promise.all([
  client.getGasPrice(),
  client.readContract({
    address: "0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE",
    abi: parseAbi(["function latestAnswer() view returns (int256)"]),
    functionName: "latestAnswer",
  }),
]);
const inr = await fetch("https://open.er-api.com/v6/latest/USD")
  .then((r) => r.json())
  .then((j) => j.rates.INR)
  .catch(() => null);
const wei = gas * gasPrice;
const fund = (wei * 3n) / 2n;
const bnbUsd = Number(answer) / 1e8;
const inrOf = (w) => (inr ? `₹${(Number(formatEther(w)) * bnbUsd * inr).toFixed(2)}` : "₹? (FX unavailable)");
console.log(`gas price      ${Number(gasPrice) / 1e9} gwei (live)`);
console.log(`BNB price      $${bnbUsd.toFixed(2)} (Chainlink)${inr ? ` · ₹${inr.toFixed(2)} per $` : ""}`);
console.log(`deploy cost    ${gas.toLocaleString("en-US")} gas = ${formatEther(wei)} BNB ≈ ${inrOf(wei)}`);
console.log(`fund deployer  ${formatEther(fund)} BNB ≈ ${inrOf(fund)}  (+50 % buffer; verification on BscScan is free)`);
