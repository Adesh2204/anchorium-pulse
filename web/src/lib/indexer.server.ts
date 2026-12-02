import type { Address, Hex, PublicClient } from "viem";
import { agentPayHubAbi } from "./abi";
import { db, type D1PreparedStatement } from "./bindings.server";
import { getPublicClient } from "./chain.server";
import type { AppConfig } from "./config-types";
import { countPublicActivity, type PublicActivity } from "./public-stats";

/**
 * Incremental event indexer for AgentPayHub, stored in D1 and run by the Worker's Cron Trigger (every minute).
 *
 * - Reads every hub event with eth_getLogs, from the deploy block up to `head - CONFIRMATIONS`. Staying behind the
 *   head means short BSC reorgs never reach the index.
 * - The cursor (`last_block`) is saved after every chunk, so a stopped run resumes where it left off.
 * - Rows are upserted by `chainId:txHash:logIndex`, so re-scanning a range is harmless.
 * - A lease (`lock_until`) stops two runs from scanning at the same time.
 * - Chunk size adapts: it halves when an RPC rejects a range and grows back after successes.
 * - Each run does at most `maxChunks` getLogs calls, so it stays within the Workers Free CPU budget (10 ms): the
 *   work is network I/O plus decoding a handful of logs. Requests never index; they only read.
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

type IndexState = { id: string; lastBlock: number; lockUntil: number; updatedAt: number; chunk: number; lastError: string | null };

/** Blocks to stay behind the head (BSC reorgs are shallow). A local fork needs none. */
const CONFIRMATIONS: Record<number, number> = { 56: 15 };
const MAX_CHUNK = 5_000;
const MIN_CHUNK = 100;
const LEASE_MS = 50_000;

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

type StateRow = { id: string; last_block: number; lock_until: number; updated_at: number; chunk: number; last_error: string | null };

async function loadState(cfg: AppConfig): Promise<IndexState> {
  const row = await db().prepare("SELECT * FROM idx_state WHERE id = ?1").bind(stateId(cfg)).first<StateRow>();
  if (row) return { id: row.id, lastBlock: row.last_block, lockUntil: row.lock_until, updatedAt: row.updated_at, chunk: row.chunk, lastError: row.last_error };
  return { id: stateId(cfg), lastBlock: Math.max(0, Number(cfg.deployBlock || "0") - 1), lockUntil: 0, updatedAt: 0, chunk: 2_000, lastError: null };
}

function saveStateStmt(s: IndexState): D1PreparedStatement {
  return db()
    .prepare(
      `INSERT INTO idx_state (id, last_block, lock_until, updated_at, chunk, last_error) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT (id) DO UPDATE SET last_block = excluded.last_block, lock_until = excluded.lock_until, updated_at = excluded.updated_at,
       chunk = excluded.chunk, last_error = excluded.last_error`,
    )
    .bind(s.id, s.lastBlock, s.lockUntil, s.updatedAt, s.chunk, s.lastError);
}

/** Takes the lease if nobody holds it. Returns false when another run is indexing right now. */
async function acquire(cfg: AppConfig): Promise<boolean> {
  const initial = await loadState(cfg);
  const now = Date.now();
  const res = await db()
    .prepare(
      `INSERT INTO idx_state (id, last_block, lock_until, updated_at, chunk, last_error) VALUES (?1, ?2, ?3, 0, ?4, NULL)
       ON CONFLICT (id) DO UPDATE SET lock_until = excluded.lock_until WHERE idx_state.lock_until < ?5`,
    )
    .bind(initial.id, initial.lastBlock, now + LEASE_MS, initial.chunk, now)
    .run();
  return (res.meta.changes ?? 0) > 0;
}

function storeStmts(rows: IndexedEvent[]): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  for (const r of rows) {
    const refId = typeof r.args.id === "string" ? r.args.id : null;
    out.push(
      db()
        .prepare(
          `INSERT OR REPLACE INTO idx_events (id, chain_id, hub, name, block, log_index, tx_hash, at, ref_id, args) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
        )
        .bind(r._id, r.chainId, r.hub, r.name, r.block, r.logIndex, r.txHash, r.at, refId, JSON.stringify(r.args)),
    );
    for (const p of r.parties) {
      out.push(db().prepare("INSERT OR IGNORE INTO idx_parties (event_id, party, block, log_index) VALUES (?1, ?2, ?3, ?4)").bind(r._id, p, r.block, r.logIndex));
    }
  }
  return out;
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

/** Scans up to `maxChunks` new block ranges. Returns quickly if another run holds the lease. */
export async function catchUp(cfg: AppConfig, maxChunks = 4): Promise<IndexStatus> {
  if (!cfg.hub) return { lastIndexedBlock: 0, head: null, lagBlocks: null, ran: false, error: "hub not configured" };
  const client = getPublicClient(cfg);
  let head: number;
  try {
    head = Number(await client.getBlockNumber()) - (CONFIRMATIONS[cfg.chainId] ?? 0);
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
  let calls = 0;
  try {
    while (state.lastBlock < head && calls < maxChunks) {
      calls++;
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
      state.lastBlock = to;
      state.updatedAt = Date.now();
      state.lastError = null;
      chunk = Math.min(MAX_CHUNK, chunk * 2);
      state.chunk = chunk;
      // Events and the cursor move together in one D1 transaction.
      await db().batch([...storeStmts(rows), saveStateStmt({ ...state, lockUntil: Date.now() + LEASE_MS })]);
    }
  } catch (e) {
    error = `getLogs: ${(e as Error).message?.slice(0, 160)}`;
    state.lastError = error;
  } finally {
    await saveStateStmt({ ...state, lockUntil: 0 })
      .run()
      .catch(() => null);
  }
  return { lastIndexedBlock: state.lastBlock, head, lagBlocks: Math.max(0, head - state.lastBlock), ran: true, error };
}

/** Last indexed block without scanning (for /api/health). */
export async function indexState(cfg: AppConfig): Promise<{ lastIndexedBlock: number; updatedAt: number; lastError: string | null }> {
  const s = await loadState(cfg);
  return { lastIndexedBlock: s.lastBlock, updatedAt: s.updatedAt, lastError: s.lastError };
}

type EventRow = { id: string; chain_id: number; hub: string; name: string; block: number; log_index: number; tx_hash: string; at: number; args: string };

function toEvent(r: EventRow): IndexedEvent {
  const args = JSON.parse(r.args) as Record<string, string | number | boolean>;
  return { _id: r.id, chainId: r.chain_id, hub: r.hub, name: r.name, block: r.block, logIndex: r.log_index, txHash: r.tx_hash as Hex, at: r.at, args, parties: partiesOf(args) };
}

/** Indexed events, newest first, optionally only those an address took part in or with a given name / id. */
export async function queryEvents(cfg: AppConfig, q: { party?: string; names?: string[]; id?: string; limit?: number }): Promise<IndexedEvent[]> {
  const limit = Math.min(200, Math.max(1, Math.floor(q.limit ?? 50) || 50));
  const hub = (cfg.hub ?? "").toLowerCase();
  const where = ["e.chain_id = ?", "e.hub = ?"];
  const params: unknown[] = [cfg.chainId, hub];
  let from = "idx_events e";
  if (q.party) {
    from = "idx_parties p JOIN idx_events e ON e.id = p.event_id";
    where.push("p.party = ?");
    params.push(q.party.toLowerCase());
  }
  if (q.names?.length) {
    where.push(`e.name IN (${q.names.map(() => "?").join(",")})`);
    params.push(...q.names);
  }
  if (q.id) {
    where.push("e.ref_id = ?");
    params.push(q.id);
  }
  params.push(limit);
  const { results } = await db()
    .prepare(`SELECT e.* FROM ${from} WHERE ${where.join(" AND ")} ORDER BY e.block DESC, e.log_index DESC LIMIT ?`)
    .bind(...params)
    .all<EventRow>();
  return results.map(toEvent);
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
  const { results } = await db()
    .prepare(
      `SELECT name, args FROM idx_events WHERE chain_id = ?1 AND hub = ?2 AND name IN (${ACTIVITY_EVENTS.map((_, i) => `?${i + 3}`).join(",")})
       ORDER BY block ASC, log_index ASC`,
    )
    .bind(cfg.chainId, (cfg.hub ?? "").toLowerCase(), ...ACTIVITY_EVENTS)
    .all<{ name: string; args: string }>();
  return countPublicActivity(
    results.map((r) => ({ name: r.name, args: JSON.parse(r.args) as Record<string, string | number | boolean> })),
    exclude,
  );
}

/** Distinct wallets that did at least one on-chain action (UserFirstSeen), minus `exclude`. */
export async function uniqueUsers(cfg: AppConfig, exclude: Set<string>): Promise<{ total: number; real: number; real24h: number }> {
  const { results } = await db()
    .prepare("SELECT args, at FROM idx_events WHERE chain_id = ?1 AND hub = ?2 AND name = 'UserFirstSeen'")
    .bind(cfg.chainId, (cfg.hub ?? "").toLowerCase())
    .all<{ args: string; at: number }>();
  const since = Date.now() / 1000 - 86_400;
  const users = results.map((r) => ({ user: String((JSON.parse(r.args) as Record<string, unknown>).user ?? ""), at: r.at }));
  const real = users.filter((u) => !exclude.has(u.user));
  return { total: users.length, real: real.length, real24h: real.filter((u) => u.at >= since).length };
}
