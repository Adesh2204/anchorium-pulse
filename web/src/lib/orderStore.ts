import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Collection, Filter, MongoServerError } from "mongodb";
import { getAddress, type Address, type Hex } from "viem";
import type { Coin } from "./coins";
import type { Fiat } from "./fiat";
import { sameAddress } from "./format";
import { getDb, isMongoConfigured } from "./mongodb";
import { isTerminal, OPEN_ORDER_TTL_MS, ORDER_STATUSES, type OrderStatus } from "./orders-shared";

/**
 * Guest Checkout order persistence, with two interchangeable backends:
 * - MongoDB Atlas (collection `guest_orders`) whenever MONGODB_URI is set: the Cloudflare Workers setup, where many
 *   short-lived isolates share one store and there is no writable disk;
 * - otherwise a local JSON file (default web/.data/orders.json, gitignored; override with ORDERS_FILE), written
 *   atomically through one in-process queue, with an in-memory fallback on read-only file systems. Offline dev and CI
 *   need no external service.
 *
 * Every read and write is scoped to one chain instance (chainId + hub + deploy block hash), so local Anvil orders
 * (31337) never appear on a BSC Mainnet (56) Sponsor Desk that shares the same database, and orders from a reset
 * local chain never mix with the current one. State changes are conditional updates (`whenStatus`), so two requests
 * racing on the same order can't both win. Buyer keys are stored only as SHA-256 hashes.
 */
export type OrderRecord = {
  id: string;
  /** chainId:hub:deployBlockHash, so orders from a reset local chain never mix with the current one. */
  instance: string;
  createdAt: number;
  updatedAt: number;
  chainId: number;
  hub: Address;
  itemId: string;
  itemName: string;
  deliverable: string;
  buyerName: string | null;
  buyerKeyHash: string;
  fiat: Fiat;
  fiatCurrencyHex: Hex;
  fiatAmountMinor: string;
  /** Settlement coin. Orders made before the multi-coin upgrade only ever hold "NATIVE" or "USDT". */
  token: Coin;
  tokenAddress: Address;
  tokenAmountWei: string;
  usdValueE8: string;
  merchantAddress: Address;
  /** Display label: "chai.ai" (merchants are always opted in), or a short address. */
  merchantHandle: string;
  status: OrderStatus;
  unlockCode: string;
  // Added with transparent fees. All optional, so orders stored before them still load unchanged.
  /** Settlement coin key at order time ("BTC", "SOL", "NATIVE"…). */
  coinSymbol?: string;
  /** Convenience fee the buyer pays the sponsor directly, off-chain (₹5 under ₹500, ₹10 from ₹500), fiat minor units. */
  sponsorFeeFiatMinor?: number;
  /** Item price + sponsor convenience fee: everything the buyer sends the sponsor off-chain, fiat minor units. */
  totalBuyerPayableFiatMinor?: number;
  /** Estimated chain network fee in INR for the sponsor's escrow transactions (the buyer pays ₹0 gas). */
  estimatedNetworkFeeInr?: number | null;
  /** Informational tax note shown with the breakdown. */
  taxNote?: string;
  /** External crypto website the buyer connected (https only); the merchant is its verified settlement relay. */
  connectedSiteUrl?: string;
  connectedSiteName?: string;
  escrow?: {
    id: string;
    txHash: Hex;
    /** Block of the createEscrow transaction (log searches start here). */
    lockBlock: string;
    deadline: number;
    amountWei: string;
    lockedAt: number;
    sponsorAddress: Address;
    /** "priya.ai" (read on bind; the sponsor signed consent to show it to this order's buyer). */
    sponsorHandle: string | null;
    sponsorProfileActive: boolean;
  };
  payoutNote?: string | null;
  payment?: { reportedAt: number; buyerRef: string | null };
  release?: { txHash: Hex | null; completedAt: number; trustIncremented: boolean | null; merchantTrustScore: number | null };
  closed?: { at: number; txHash: Hex | null };
};

/** The chain an order belongs to. Every store call is limited to one scope. */
export type OrderScope = { chainId: number; instance: string };

export type OrderQuery = {
  status?: OrderStatus;
  /** createdAt >= this (ms). */
  createdSince?: number;
  /** Bound to an escrow locked by this wallet. */
  sponsor?: Address;
  /** Paying this merchant. */
  merchant?: Address;
  hasEscrow?: boolean;
  /** Not finished yet, or finished after this time (ms). */
  activeOrUpdatedAfter?: number;
  limit?: number;
};

/** Fields an update may set (identity and chain scope never change). */
export type OrderPatch = Partial<Omit<OrderRecord, "id" | "instance" | "chainId" | "hub" | "createdAt">>;

/** Thrown when an escrow is already bound to another order of the same chain. */
export class DuplicateEscrowError extends Error {
  constructor(escrowId: string) {
    super(`escrow ${escrowId} is already bound to an order`);
    this.name = "DuplicateEscrowError";
  }
}

export type OrderStorage = "mongodb" | "local-file";

/** Which backend this server instance uses (a label only; no connection details). */
export function orderStorage(): OrderStorage {
  return isMongoConfigured() ? "mongodb" : "local-file";
}

const TERMINAL = ORDER_STATUSES.filter(isTerminal);
const LOCAL_CHAIN_ID = 31337;

/** Addresses are stored checksummed so exact-match queries work. */
function normaliseRecord<T extends Omit<OrderRecord, "id"> | OrderPatch>(r: T): T {
  const out = { ...r };
  if (out.merchantAddress) out.merchantAddress = getAddress(out.merchantAddress);
  if (out.escrow) out.escrow = { ...out.escrow, sponsorAddress: getAddress(out.escrow.sponsorAddress) };
  return out;
}

// ───────────────────────────── MongoDB backend ─────────────────────────────

const COLLECTION = "guest_orders";
const DUPLICATE_KEY = 11000;

/** Stored shape: `id` is kept as `orderId`, and `escrowId` mirrors escrow.id for indexing. */
type OrderDoc = Omit<OrderRecord, "id"> & { orderId: string; escrowId?: string };

const mg = globalThis as typeof globalThis & { _anchoriumOrderIndexes?: Promise<void> };

async function collection(): Promise<Collection<OrderDoc>> {
  const coll = (await getDb()).collection<OrderDoc>(COLLECTION);
  // Created once per cold start; createIndex is a no-op when the index already exists.
  mg._anchoriumOrderIndexes ??= Promise.all([
    coll.createIndex({ orderId: 1 }, { unique: true, name: "orderId_unique" }),
    coll.createIndex({ chainId: 1, createdAt: -1 }, { name: "chain_createdAt" }),
    coll.createIndex({ chainId: 1, escrowId: 1 }, { sparse: true, name: "chain_escrowId" }),
    // One order per escrow within a chain instance: the database itself rejects a double bind.
    coll.createIndex(
      { instance: 1, escrowId: 1 },
      { unique: true, partialFilterExpression: { escrowId: { $exists: true } }, name: "instance_escrowId_unique" },
    ),
  ]).then(
    () => undefined,
    (error: unknown) => {
      mg._anchoriumOrderIndexes = undefined;
      throw error;
    },
  );
  await mg._anchoriumOrderIndexes;
  return coll;
}

function toDoc(r: Omit<OrderRecord, "id">, id: string): OrderDoc {
  const doc: OrderDoc = { ...normaliseRecord(r), orderId: id };
  if (r.escrow) doc.escrowId = r.escrow.id;
  return doc;
}

function fromDoc(doc: OrderDoc & { _id?: unknown }): OrderRecord {
  const { orderId, escrowId: _escrowId, _id, ...rest } = doc;
  return { id: orderId, ...rest };
}

const isDuplicateKey = (error: unknown): error is MongoServerError =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === DUPLICATE_KEY;

const duplicateOn = (error: MongoServerError, field: string) =>
  !!(error.keyPattern && field in error.keyPattern) || String(error.message).includes(field);

function scopeFilter(scope: OrderScope): Filter<OrderDoc> {
  return { chainId: scope.chainId, instance: scope.instance };
}

function queryFilter(scope: OrderScope, q: OrderQuery): Filter<OrderDoc> {
  const f: Record<string, unknown> = { ...scopeFilter(scope) };
  if (q.status) f.status = q.status;
  if (q.createdSince !== undefined) f.createdAt = { $gte: q.createdSince };
  if (q.sponsor) f["escrow.sponsorAddress"] = getAddress(q.sponsor);
  if (q.merchant) f.merchantAddress = getAddress(q.merchant);
  if (q.hasEscrow) f.escrowId = { $exists: true };
  if (q.activeOrUpdatedAfter !== undefined) {
    f.$or = [{ status: { $nin: TERMINAL } }, { updatedAt: { $gt: q.activeOrUpdatedAfter } }];
  }
  return f as Filter<OrderDoc>;
}

const mongo = {
  async get(scope: OrderScope, id: string): Promise<OrderRecord | null> {
    const doc = await (await collection()).findOne({ ...scopeFilter(scope), orderId: id }, { projection: { _id: 0 } });
    return doc ? fromDoc(doc) : null;
  },

  async list(scope: OrderScope, q: OrderQuery): Promise<OrderRecord[]> {
    const cursor = (await collection()).find(queryFilter(scope, q), { projection: { _id: 0 } }).sort({ createdAt: -1 });
    if (q.limit) cursor.limit(q.limit);
    return (await cursor.toArray()).map(fromDoc);
  },

  async count(scope: OrderScope, q: OrderQuery): Promise<number> {
    return (await collection()).countDocuments(queryFilter(scope, q));
  },

  async findByEscrow(chainId: number, hub: Address, escrowId: string): Promise<OrderRecord | null> {
    const docs = await (await collection())
      .find({ chainId, escrowId }, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(20)
      .toArray();
    const doc = docs.find((d) => sameAddress(d.hub, hub));
    return doc ? fromDoc(doc) : null;
  },

  async insert(record: Omit<OrderRecord, "id">, candidateIds: Iterable<string>): Promise<OrderRecord> {
    const coll = await collection();
    for (const id of candidateIds) {
      const doc = toDoc(record, id);
      try {
        await coll.insertOne({ ...doc });
        return fromDoc(doc);
      } catch (error) {
        if (isDuplicateKey(error) && duplicateOn(error, "orderId")) continue; // id taken: try the next one
        throw error;
      }
    }
    throw new Error("order id space exhausted");
  },

  async update(scope: OrderScope, id: string, whenStatus: readonly OrderStatus[] | undefined, patch: OrderPatch): Promise<OrderRecord | null> {
    const set: Record<string, unknown> = { ...normaliseRecord(patch) };
    if (patch.escrow) set.escrowId = patch.escrow.id;
    const filter: Filter<OrderDoc> = { ...scopeFilter(scope), orderId: id, ...(whenStatus ? { status: { $in: [...whenStatus] } } : {}) };
    try {
      const doc = await (await collection()).findOneAndUpdate(filter, { $set: set }, { returnDocument: "after", projection: { _id: 0 } });
      return doc ? fromDoc(doc) : null;
    } catch (error) {
      if (patch.escrow && isDuplicateKey(error) && duplicateOn(error, "escrowId")) throw new DuplicateEscrowError(patch.escrow.id);
      throw error;
    }
  },

  /**
   * A restarted Anvil can never settle its old orders, so local-chain orders from other instances are dropped.
   * Mainnet orders are never deleted here: a shared database may serve other deployments of the same chain.
   */
  async purgeStale(scope: OrderScope): Promise<void> {
    if (scope.chainId !== LOCAL_CHAIN_ID) return;
    await (await collection()).deleteMany({ chainId: LOCAL_CHAIN_ID, instance: { $ne: scope.instance } });
  },
};

// ───────────────────────────── local JSON file backend ─────────────────────────────

type StoreFile = { version: 1; orders: OrderRecord[] };
type State = { mode: "file" | "memory"; file: string; memory: Map<string, OrderRecord>; queue: Promise<unknown>; warned: boolean };

const MAX_ORDERS = 500;
const g = globalThis as typeof globalThis & { __anchoriumOrderStore?: State };

function state(): State {
  if (!g.__anchoriumOrderStore) {
    const configured = process.env.ORDERS_FILE?.trim();
    g.__anchoriumOrderStore = {
      mode: "file",
      file: configured || path.join(process.cwd(), ".data", "orders.json"),
      memory: new Map(),
      queue: Promise.resolve(),
      warned: false,
    };
  }
  return g.__anchoriumOrderStore;
}

function fallBackToMemory(st: State, reason: string) {
  st.mode = "memory";
  if (!st.warned) {
    st.warned = true;
    console.warn(`[orders] ${st.file} is not usable (${reason}); keeping Guest Checkout orders in memory for this server instance.`);
  }
}

async function readAll(st: State): Promise<Map<string, OrderRecord>> {
  if (st.mode === "memory") return new Map(st.memory);
  try {
    const raw = await readFile(/*turbopackIgnore: true*/ st.file, "utf8");
    const parsed = JSON.parse(raw) as Partial<StoreFile>;
    const orders = Array.isArray(parsed.orders) ? parsed.orders : [];
    return new Map(orders.map((o) => [o.id, o]));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return new Map();
    if (error instanceof SyntaxError) {
      // A damaged file must not take the shop down: set it aside and start clean.
      const aside = `${st.file}.corrupt-${Date.now()}`;
      await rename(/*turbopackIgnore: true*/ st.file, aside).catch(() => undefined);
      console.warn(`[orders] ${st.file} was not valid JSON; moved it to ${aside}.`);
      return new Map();
    }
    fallBackToMemory(st, code ?? "read error");
    return new Map(st.memory);
  }
}

async function writeAll(st: State, orders: Map<string, OrderRecord>): Promise<void> {
  st.memory = new Map(orders);
  if (st.mode === "memory") return;
  const tmp = `${st.file}.${process.pid}.${Date.now()}.tmp`;
  try {
    await mkdir(/*turbopackIgnore: true*/ path.dirname(st.file), { recursive: true });
    const body: StoreFile = { version: 1, orders: [...orders.values()] };
    await writeFile(/*turbopackIgnore: true*/ tmp, JSON.stringify(body, null, 2), "utf8");
    await rename(/*turbopackIgnore: true*/ tmp, st.file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "write error";
    if (["EROFS", "EACCES", "EPERM", "ENOENT", "ENOTDIR", "ENOSPC"].includes(code)) {
      fallBackToMemory(st, code);
      return;
    }
    throw error;
  }
}

/** Keeps the file bounded: drops finished and stale-open orders first, oldest first. */
function prune(orders: Map<string, OrderRecord>, now: number) {
  if (orders.size <= MAX_ORDERS) return;
  const disposable = [...orders.values()]
    .filter((o) => isTerminal(o.status) || (o.status === "OPEN" && now - o.createdAt > OPEN_ORDER_TTL_MS))
    .sort((a, b) => a.updatedAt - b.updatedAt);
  for (const o of disposable) {
    if (orders.size <= MAX_ORDERS) break;
    orders.delete(o.id);
  }
}

function serialize<T>(st: State, task: () => Promise<T>): Promise<T> {
  const run = st.queue.then(task, task);
  st.queue = run.catch(() => undefined);
  return run;
}

function readSnapshot(): Promise<Map<string, OrderRecord>> {
  const st = state();
  return serialize(st, () => readAll(st));
}

/** Read-modify-write under the file lock; the map is persisted only when `fn` reports a change. */
function mutate<T>(fn: (orders: Map<string, OrderRecord>) => { changed: boolean; result: T }): Promise<T> {
  const st = state();
  return serialize(st, async () => {
    const orders = await readAll(st);
    const { changed, result } = fn(orders);
    if (changed) {
      prune(orders, Date.now());
      await writeAll(st, orders);
    }
    return result;
  });
}

const inScope = (o: OrderRecord, scope: OrderScope) => o.chainId === scope.chainId && o.instance === scope.instance;

function matches(o: OrderRecord, q: OrderQuery): boolean {
  if (q.status && o.status !== q.status) return false;
  if (q.createdSince !== undefined && o.createdAt < q.createdSince) return false;
  if (q.sponsor && !(o.escrow && sameAddress(o.escrow.sponsorAddress, q.sponsor))) return false;
  if (q.merchant && !sameAddress(o.merchantAddress, q.merchant)) return false;
  if (q.hasEscrow && !o.escrow) return false;
  if (q.activeOrUpdatedAfter !== undefined && isTerminal(o.status) && o.updatedAt <= q.activeOrUpdatedAfter) return false;
  return true;
}

const file = {
  async get(scope: OrderScope, id: string): Promise<OrderRecord | null> {
    const o = (await readSnapshot()).get(id);
    return o && inScope(o, scope) ? o : null;
  },

  async list(scope: OrderScope, q: OrderQuery): Promise<OrderRecord[]> {
    const all = [...(await readSnapshot()).values()].filter((o) => inScope(o, scope) && matches(o, q)).sort((a, b) => b.createdAt - a.createdAt);
    return q.limit ? all.slice(0, q.limit) : all;
  },

  async count(scope: OrderScope, q: OrderQuery): Promise<number> {
    return (await file.list(scope, { ...q, limit: undefined })).length;
  },

  async findByEscrow(chainId: number, hub: Address, escrowId: string): Promise<OrderRecord | null> {
    for (const o of (await readSnapshot()).values()) {
      if (o.chainId === chainId && o.escrow?.id === escrowId && sameAddress(o.hub, hub)) return o;
    }
    return null;
  },

  insert(record: Omit<OrderRecord, "id">, candidateIds: Iterable<string>): Promise<OrderRecord> {
    return mutate((orders) => {
      for (const id of candidateIds) {
        if (orders.has(id)) continue;
        const created: OrderRecord = { ...normaliseRecord(record), id };
        orders.set(id, created);
        return { changed: true, result: created };
      }
      throw new Error("order id space exhausted");
    });
  },

  update(scope: OrderScope, id: string, whenStatus: readonly OrderStatus[] | undefined, patch: OrderPatch): Promise<OrderRecord | null> {
    return mutate((orders) => {
      const cur = orders.get(id);
      if (!cur || !inScope(cur, scope) || (whenStatus && !whenStatus.includes(cur.status))) return { changed: false, result: null };
      if (patch.escrow) {
        for (const o of orders.values()) {
          if (o.id !== id && o.instance === scope.instance && o.escrow?.id === patch.escrow.id) throw new DuplicateEscrowError(patch.escrow.id);
        }
      }
      const next: OrderRecord = { ...cur, ...normaliseRecord(patch) };
      orders.set(id, next);
      return { changed: true, result: next };
    });
  },

  /** The file is this machine's own: drop every order a reset or switched chain can no longer settle. */
  purgeStale(scope: OrderScope): Promise<void> {
    return mutate((orders) => {
      let changed = false;
      for (const [key, o] of orders) {
        if (o.instance !== scope.instance) {
          orders.delete(key);
          changed = true;
        }
      }
      return { changed, result: undefined };
    });
  },
};

// ───────────────────────────── public API ─────────────────────────────

const backend = () => (isMongoConfigured() ? mongo : file);

/** One order of this chain instance, or null (unknown id, or an order of another chain). */
export function getOrderRecord(scope: OrderScope, id: string): Promise<OrderRecord | null> {
  return backend().get(scope, id);
}

/** Orders of this chain instance matching `q`, newest first. */
export function listOrderRecords(scope: OrderScope, q: OrderQuery = {}): Promise<OrderRecord[]> {
  return backend().list(scope, q);
}

export function countOrderRecords(scope: OrderScope, q: OrderQuery = {}): Promise<number> {
  return backend().count(scope, q);
}

/** The order that bound escrow `escrowId` on this hub, if any (used to recover a memo for receipts). */
export function findOrderByEscrow(chainId: number, hub: Address, escrowId: string): Promise<OrderRecord | null> {
  return backend().findByEscrow(chainId, hub, escrowId);
}

/** Stores a new order under the first free id from `candidateIds`. */
export function insertOrderRecord(record: Omit<OrderRecord, "id">, candidateIds: Iterable<string>): Promise<OrderRecord> {
  return backend().insert(record, candidateIds);
}

/**
 * Applies `patch` atomically, only if the order is in this scope and (when given) currently in one of `whenStatus`.
 * Returns the updated order, or null when nothing matched. Throws DuplicateEscrowError when the patch binds an
 * escrow that another order of the same chain already holds.
 */
export function updateOrderRecord(
  scope: OrderScope,
  id: string,
  whenStatus: readonly OrderStatus[] | undefined,
  patch: OrderPatch,
): Promise<OrderRecord | null> {
  return backend().update(scope, id, whenStatus, patch);
}

/** Drops orders a reset local chain can never settle (see each backend for the exact rule). */
export function purgeStaleOrders(scope: OrderScope): Promise<void> {
  return backend().purgeStale(scope);
}
