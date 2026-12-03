import { AsyncLocalStorage } from "node:async_hooks";
import { createPublicClient, fallback, getAddress, http, isAddress, type Address, type PublicClient } from "viem";
import { agentPayHubAbi } from "./abi";
import { agentIdAbi } from "./agent-id-abi";
import { chainFromConfig } from "./chains";
import type { AppConfig } from "./config-types";

// One client per request on the Worker: viem keeps promises inside a client (JSON-RPC batches, request de-duplication,
// the block-number cache), and Workers drop a promise that outlives the request that created it. The Worker runs each
// request inside runWithClientScope(); outside one (Node scripts, tests) the client is shared.
const shared = new Map<string, PublicClient>();
const scope = new AsyncLocalStorage<Map<string, PublicClient>>();

/** Runs `fn` with its own set of RPC clients (one Worker request or cron run). */
export function runWithClientScope<T>(fn: () => T): T {
  return scope.run(new Map(), fn);
}

/** viem public client for the configured chain (JSON-RPC batching on). */
export function getPublicClient(cfg: AppConfig): PublicClient {
  const urls = cfg.rpcUrls?.length ? cfg.rpcUrls : [cfg.rpcUrl];
  const key = `${cfg.chainId}:${urls.join(",")}`;
  const bucket = scope.getStore() ?? shared;
  let client = bucket.get(key);
  if (!client) {
    client = createPublicClient({
      chain: chainFromConfig(cfg),
      // Primary first, then public fallbacks: one RPC timing out never fails a request on its own.
      transport: fallback(urls.map((url) => http(url, { batch: { batchSize: 50 }, timeout: 8_000, retryCount: 1 }))),
    }) as PublicClient;
    bucket.set(key, client);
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

const allowCache = new Map<string, { at: number; allowed: boolean | null }>();
const ALLOW_TTL_MS = 60_000;
const LOCAL_ALLOW_TTL_MS = 3_000;

/**
 * Whether the hub settles this token (`allowedToken`), cached 60 s (3 s on local Anvil, so a coin the owner just
 * enabled shows up almost at once). NATIVE (the zero address) is always allowed by the hub's constructor. Returns
 * null when the chain can't be read, so callers can tell "not enabled" from "unknown".
 */
export async function isTokenAllowed(cfg: AppConfig, token: Address): Promise<boolean | null> {
  if (!cfg.hub) return null;
  const key = `${cfg.chainId}:${cfg.hub}:${token.toLowerCase()}`;
  const hit = allowCache.get(key);
  if (hit && Date.now() - hit.at < ((!(process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet") && cfg.mode === "local") ? LOCAL_ALLOW_TTL_MS : ALLOW_TTL_MS)) return hit.allowed;
  let allowed: boolean | null;
  try {
    allowed = await getPublicClient(cfg).readContract({ address: cfg.hub, abi: agentPayHubAbi, functionName: "allowedToken", args: [token] });
  } catch {
    allowed = null;
  }
  // Only cache real answers; an RPC hiccup is retried on the next request.
  if (allowed !== null) allowCache.set(key, { at: Date.now(), allowed });
  return allowed;
}
