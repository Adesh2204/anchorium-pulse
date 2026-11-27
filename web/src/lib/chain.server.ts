import { createPublicClient, getAddress, http, isAddress, type Address, type PublicClient } from "viem";
import { agentPayHubAbi } from "./abi";
import { agentIdAbi } from "./agent-id-abi";
import { chainFromConfig } from "./chains";
import type { AppConfig } from "./config-types";

const clients = new Map<string, PublicClient>();

/** Cached viem public client for the configured chain (JSON-RPC batching on). */
export function getPublicClient(cfg: AppConfig): PublicClient {
  const key = `${cfg.chainId}:${cfg.rpcUrl}`;
  let client = clients.get(key);
  if (!client) {
    client = createPublicClient({
      chain: chainFromConfig(cfg),
      transport: http(cfg.rpcUrl, { batch: { batchSize: 50 }, timeout: 8_000, retryCount: 1 }),
    }) as PublicClient;
    clients.set(key, client);
  }
  return client;
}

export type PublicProfile = {
  address: Address;
  active: boolean;
  /** Agent ID handle without ".ai"; only read for opted-in (active) profiles. */
  handle: string | null;
  activatedAt: number;
  paymentsReceived: number;
  paymentsSent: number;
  escrowsCompleted: number;
  uniqueTrustedPayers: number;
};

/**
 * Profile data for an address, revealing the handle ONLY when the profile is active (opted in).
 * Holder status of non-opted-in wallets is never returned.
 */
export async function readPublicProfile(cfg: AppConfig, address: Address): Promise<PublicProfile> {
  if (!cfg.hub) throw new Error("Hub address not configured");
  const client = getPublicClient(cfg);
  const p = await client.readContract({ address: cfg.hub, abi: agentPayHubAbi, functionName: "getProfile", args: [address] });
  let handle: string | null = null;
  if (p.active && cfg.agentId) {
    try {
      const h = await client.readContract({ address: cfg.agentId, abi: agentIdAbi, functionName: "handleOf", args: [address] });
      handle = h ? h.replace(/\.ai$/, "") : null;
    } catch {
      handle = null;
    }
  }
  return {
    address,
    active: p.active,
    handle,
    activatedAt: p.activatedAt,
    paymentsReceived: p.paymentsReceived,
    paymentsSent: p.paymentsSent,
    escrowsCompleted: p.escrowsCompleted,
    uniqueTrustedPayers: p.uniqueTrustedPayers,
  };
}

/** Normalises a "/pay/[target]" style target: address, "chai" or "chai.ai". */
export function parseTarget(raw: string): { kind: "address"; address: Address } | { kind: "handle"; handle: string } | null {
  const value = decodeURIComponent(raw).trim().replace(/^@/, "");
  if (!value) return null;
  if (isAddress(value)) return { kind: "address", address: getAddress(value) };
  if (/^[^\s/?#]{1,64}$/.test(value)) return { kind: "handle", handle: value };
  return null;
}

/**
 * Resolves a target to an opted-in profile, or null. Handles go through `resolveActiveProfile` (opted-in only),
 * addresses are checked for an active profile, so this is never a lookup directory.
 */
export async function resolveOptedIn(cfg: AppConfig, raw: string): Promise<PublicProfile | null> {
  if (!cfg.hub) throw new Error("Hub address not configured");
  const target = parseTarget(raw);
  if (!target) return null;
  let address: Address;
  if (target.kind === "address") {
    address = target.address;
  } else {
    address = await getPublicClient(cfg).readContract({
      address: cfg.hub,
      abi: agentPayHubAbi,
      functionName: "resolveActiveProfile",
      args: [target.handle],
    });
    if (address === "0x0000000000000000000000000000000000000000") return null;
  }
  const profile = await readPublicProfile(cfg, address);
  return profile.active ? profile : null;
}
