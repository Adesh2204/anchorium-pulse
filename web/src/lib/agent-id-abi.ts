import { parseAbi } from "viem";

/** The two Agent ID reads the app needs (same on the SPACE ID mainnet contract and MockAgentID). */
export const agentIdAbi = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function handleOf(address owner) view returns (string)",
]);
