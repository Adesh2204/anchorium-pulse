import type { Address, Hex, PublicClient } from "viem";
import { agentPayHubAbi } from "./abi";
import { getPublicClient } from "./chain.server";
import type { AppConfig } from "./config-types";
import { getDb, isMongoConfigured } from "./mongodb";
import { countPublicActivity, type PublicActivity } from "./public-stats";

/**
 * Incremental event indexer for AgentPayHub.
 *
 * - Reads every hub event with eth_getLogs, from the deploy block up to `head - CONFIRMATIONS`. Staying behind the
 *   head means short BSC reorgs never reach the index.
 * - The cursor (`lastBlock`) is saved after every chunk, so a restart or a serverless timeout resumes where it stopped.
 * - Rows are upserted by `chainId:txHash:logIndex`, so re-scanning a range is harmless.
 * - A lease (`lockUntil`) stops two serverless instances from scanning at the same time.
 * - Chunk size adapts: it halves when an RPC rejects a range and grows back after successes.
 *
 * It runs on demand (from /api/health, which an uptime monitor pings every 5 minutes, and from read routes) with a
 * time budget, so there is no long-running worker to host. Without MongoDB (local dev) it keeps the index in memory.
 */

export type IndexedEvent = {
  _id: string;
  chainId: number;
  hub: string;
  name: string;
  block: number;
  logIndex: number;
  txHash: Hex;
  /** Unix seconds (block time). */
  at: number;
  /** Event args with bigints as decimal strings. */
  args: Record<string, string | number | boolean>;
  /** Lower-case addresses that took part (payer, payee, recipient, creator, user...). */
  parties: string[];
};

type IndexState = { _id: string; lastBlock: number; lockUntil: number; updatedAt: number; chunk: number; lastError: string | null };

/** Blocks to stay behind the head (BSC reorgs are shallow). Anvil needs none; every other chain uses 15. */
const CONFIRMATIONS: Record<number, number> = { 56: 15, 31337: 0 };
const MAX_CHUNK = 5_000;
const MIN_CHUNK = 100;
const LEASE_MS = 20_000;

type MemIndex = { events: Map<string, IndexedEvent>; state: Map<string, IndexState> };
const g = globalThis as typeof globalThis & { _apIndex?: MemIndex };
const mem: MemIndex = (g._apIndex ??= { events: new Map(), state: new Map() });

function stateId(cfg: AppConfig): string {
  return `${cfg.chainId}:${(cfg.hub ?? "").toLowerCase()}`;
}

function plain(args: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(args ?? {})) {
    if (typeof v === "bigint") out[k] = v.toString();
    else if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v) ? v.toLowerCase() : v;
  }
  return out;
}

function partiesOf(args: Record<string, string | number | boolean>): string[] {
  return [...new Set(Object.values(args).filter((v): v is string => typeof v === "string" && /^0x[0-9a-f]{40}$/.test(v)))].filter(
    (a) => a !== "0x0000000000000000000000000000000000000000",
  );
}

async function loadState(cfg: AppConfig): Promise<IndexState> {
  const id = stateId(cfg);
  const fresh: IndexState = { _id: id, lastBlock: Math.max(0, Number(cfg.deployBlock || "0") - 1), lockUntil: 0, updatedAt: 0, chunk: 2_000, lastError: null };
  if (!isMongoConfigured()) return mem.state.get(id) ?? fresh;
  const db = await getDb();
  return (await db.collection<IndexState>("idx_state").findOne({ _id: id })) ?? fresh;
}

async function saveState(state: IndexState): Promise<void> {
  if (!isMongoConfigured()) {
    mem.state.set(state._id, state);
    return;
  }
  const db = await getDb();
  await db.collection<IndexState>("idx_state").updateOne({ _id: state._id }, { $set: state }, { upsert: true });
}

/** Takes the lease if nobody holds it. Returns false when another instance is indexing right now. */
async function acquire(cfg: AppConfig): Promise<boolean> {
  const id = stateId(cfg);
  const now = Date.now();
  if (!isMongoConfigured()) {
    const s = mem.state.get(id);
    if (s && s.lockUntil > now) return false;
    mem.state.set(id, { ...(s ?? (await loadState(cfg))), lockUntil: now + LEASE_MS });
    return true;
  }
  const db = await getDb();
  const col = db.collection<IndexState>("idx_state");
  const initial = await loadState(cfg);
  try {
    const res = await col.findOneAndUpdate(
      { _id: id, $or: [{ lockUntil: { $lt: now } }, { lockUntil: { $exists: false } }] },
      { $set: { lockUntil: now + LEASE_MS }, $setOnInsert: { lastBlock: initial.lastBlock, updatedAt: 0, chunk: initial.chunk, lastError: null } },
      { upsert: true, returnDocument: "after" },
    );
    return !!res;
  } catch {
    // Duplicate-key on upsert = someone else holds the lease.
    return false;
  }
}

async function storeEvents(rows: IndexedEvent[]): Promise<void> {
  if (!rows.length) return;
  if (!isMongoConfigured()) {
    for (const r of rows) mem.events.set(r._id, r);
    return;
  }
  const db = await getDb();
  const col = db.collection<IndexedEvent>("idx_events");
  await col.bulkWrite(rows.map((r) => ({ replaceOne: { filter: { _id: r._id }, replacement: r, upsert: true } })), { ordered: false });
}

let indexesReady: Promise<unknown> | null = null;
async function ensureIndexes(): Promise<void> {
  if (!isMongoConfigured()) return;
  indexesReady ??= (async () => {
    const db = await getDb();
    const col = db.collection("idx_events");
    await col.createIndex({ chainId: 1, hub: 1, parties: 1, block: -1 });
    await col.createIndex({ chainId: 1, hub: 1, name: 1, block: -1 });
    await col.createIndex({ chainId: 1, hub: 1, "args.id": 1 });
  })().catch(() => {
    indexesReady = null;
  });
  await indexesReady;
}

async function blockTimes(client: PublicClient, blocks: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  await Promise.all(
    [...new Set(blocks)].map(async (n) => {
      try {
        const b = await client.getBlock({ blockNumber: BigInt(n) });
        out.set(n, Number(b.timestamp));
      } catch {
        out.set(n, 0);
      }
    }),
  );
  return out;
}

export type IndexStatus = { lastIndexedBlock: number; head: number | null; lagBlocks: number | null; ran: boolean; error: string | null };

/** Scans new blocks for up to `budgetMs`. Safe to call from any request; returns quickly if another run is active. */
export async function catchUp(cfg: AppConfig, budgetMs = 6_000): Promise<IndexStatus> {
  if (!cfg.hub) return { lastIndexedBlock: 0, head: null, lagBlocks: null, ran: false, error: "hub not configured" };
  await ensureIndexes();
  const client = getPublicClient(cfg);
  const started = Date.now();
  let head: number;
  try {
    head = Number(await client.getBlockNumber()) - (CONFIRMATIONS[cfg.chainId] ?? 15);
  } catch (error) {
    const s = await loadState(cfg);
    return { lastIndexedBlock: s.lastBlock, head: null, lagBlocks: null, ran: false, error: `rpc: ${(error as Error).message?.slice(0, 120)}` };
  }
  if (!(await acquire(cfg))) {
    const s = await loadState(cfg);
    return { lastIndexedBlock: s.lastBlock, head, lagBlocks: Math.max(0, head - s.lastBlock), ran: false, error: null };
  }
  const state = await loadState(cfg);
  let chunk = Math.min(MAX_CHUNK, Math.max(MIN_CHUNK, state.chunk || 2_000));
  let error: string | null = null;
  try {
    while (state.lastBlock < head && Date.now() - started < budgetMs) {
      const from = state.lastBlock + 1;
      const to = Math.min(head, from + chunk - 1);
      let logs;
      try {
        logs = await client.getContractEvents({ address: cfg.hub as Address, abi: agentPayHubAbi, fromBlock: BigInt(from), toBlock: BigInt(to) });
      } catch (e) {
        if (chunk > MIN_CHUNK) {
          chunk = Math.max(MIN_CHUNK, Math.floor(chunk / 2));
          continue;
        }
        throw e;
      }
      const times = await blockTimes(client, logs.map((l) => Number(l.blockNumber)));
      const rows: IndexedEvent[] = logs.map((l) => {
        const args = plain((l as unknown as { args: Record<string, unknown> }).args);
        return {
          _id: `${cfg.chainId}:${l.transactionHash}:${l.logIndex}`,
          chainId: cfg.chainId,
          hub: (cfg.hub as string).toLowerCase(),
          name: l.eventName as string,
          block: Number(l.blockNumber),
          logIndex: Number(l.logIndex),
          txHash: l.transactionHash as Hex,
          at: times.get(Number(l.blockNumber)) ?? 0,
          args,
          parties: partiesOf(args),
        };
      });
      await storeEvents(rows);
      state.lastBlock = to;
      state.updatedAt = Date.now();
      state.lastError = null;
      chunk = Math.min(MAX_CHUNK, chunk * 2);
      state.chunk = chunk;
      await saveState({ ...state, lockUntil: Date.now() + LEASE_MS });
    }
  } catch (e) {
    error = `getLogs: ${(e as Error).message?.slice(0, 160)}`;
    state.lastError = error;
  } finally {
    await saveState({ ...state, lockUntil: 0 }).catch(() => null);
  }
  return { lastIndexedBlock: state.lastBlock, head, lagBlocks: Math.max(0, head - state.lastBlock), ran: true, error };
}

/** Last indexed block without scanning (for /api/health when the RPC is down). */
export async function indexState(cfg: AppConfig): Promise<{ lastIndexedBlock: number; updatedAt: number; lastError: string | null }> {
  const s = await loadState(cfg);
  return { lastIndexedBlock: s.lastBlock, updatedAt: s.updatedAt, lastError: s.lastError };
}

/** Indexed events, newest first, optionally only those an address took part in or with a given name / id. */
export async function queryEvents(
  cfg: AppConfig,
  q: { party?: string; names?: string[]; id?: string; limit?: number },
): Promise<IndexedEvent[]> {
  const limit = Math.min(200, Math.max(1, q.limit ?? 50));
  const hub = (cfg.hub ?? "").toLowerCase();
  if (!isMongoConfigured()) {
    return [...mem.events.values()]
      .filter((e) => e.chainId === cfg.chainId && e.hub === hub)
      .filter((e) => !q.party || e.parties.includes(q.party.toLowerCase()))
      .filter((e) => !q.names || q.names.includes(e.name))
      .filter((e) => !q.id || e.args.id === q.id)
      .sort((a, b) => b.block - a.block || b.logIndex - a.logIndex)
      .slice(0, limit);
  }
  const db = await getDb();
  const filter: Record<string, unknown> = { chainId: cfg.chainId, hub };
  if (q.party) filter.parties = q.party.toLowerCase();
  if (q.names) filter.name = { $in: q.names };
  if (q.id) filter["args.id"] = q.id;
  return db.collection<IndexedEvent>("idx_events").find(filter).sort({ block: -1, logIndex: -1 }).limit(limit).toArray();
}

const ACTIVITY_EVENTS = [
  "ProfileActivated",
  "ProfileDeactivated",
  "PaymentSent",
  "EscrowCreated",
  "EscrowReleased",
  "EscrowCancelled",
  "EscrowRefunded",
  "SplitCreated",
  "SplitSharePaid",
];

/** Actions and USD volume with `exclude` (team wallets) left out, from every indexed hub event, oldest first. */
export async function publicActivity(cfg: AppConfig, exclude: Set<string>): Promise<PublicActivity> {
  const hub = (cfg.hub ?? "").toLowerCase();
  const rows: IndexedEvent[] = isMongoConfigured()
    ? await (await getDb())
        .collection<IndexedEvent>("idx_events")
        .find({ chainId: cfg.chainId, hub, name: { $in: ACTIVITY_EVENTS } }, { projection: { name: 1, args: 1, block: 1, logIndex: 1 } })
        .sort({ block: 1, logIndex: 1 })
        .toArray()
    : [...mem.events.values()]
        .filter((e) => e.chainId === cfg.chainId && e.hub === hub && ACTIVITY_EVENTS.includes(e.name))
        .sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
  const lower = (v: string | number | boolean) => (typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v) ? v.toLowerCase() : v);
  const events = rows.map((e) => ({ name: e.name, args: Object.fromEntries(Object.entries(e.args).map(([k, v]) => [k, lower(v)])) }));
  return countPublicActivity(events, exclude);
}

/** Distinct wallets that did at least one on-chain action (UserFirstSeen), minus `exclude`. */
export async function uniqueUsers(cfg: AppConfig, exclude: Set<string>): Promise<{ total: number; real: number; real24h: number }> {
  const rows = await queryEvents(cfg, { names: ["UserFirstSeen"], limit: 200 });
  // Above 200 users, count in the database instead of in memory.
  let all = rows;
  if (rows.length === 200 && isMongoConfigured()) {
    const db = await getDb();
    all = await db
      .collection<IndexedEvent>("idx_events")
      .find({ chainId: cfg.chainId, hub: (cfg.hub ?? "").toLowerCase(), name: "UserFirstSeen" }, { projection: { args: 1, at: 1 } })
      .toArray();
  }
  const since = Date.now() / 1000 - 86_400;
  const users = all.map((e) => ({ user: String(e.args.user ?? ""), at: e.at }));
  const real = users.filter((u) => !exclude.has(u.user));
  return { total: users.length, real: real.length, real24h: real.filter((u) => u.at >= since).length };
}
