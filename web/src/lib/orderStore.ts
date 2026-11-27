import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Address, Hex } from "viem";
import type { Fiat } from "./fiat";
import { isTerminal, OPEN_ORDER_TTL_MS, type OrderStatus } from "./orders-shared";

/**
 * Guest Checkout order persistence, with zero external services:
 * - local / Node: a JSON file (default web/.data/orders.json, gitignored; override with ORDERS_FILE), written
 *   atomically (temp file + rename) through one in-process queue;
 * - read-only serverless file systems: an in-memory map for the life of the server instance.
 * Buyer keys are stored only as SHA-256 hashes; sponsors prove access with a wallet signature instead of a key.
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
  token: "NATIVE" | "USDT";
  tokenAddress: Address;
  tokenAmountWei: string;
  usdValueE8: string;
  merchantAddress: Address;
  /** Display label: "chai.ai" (merchants are always opted in), or a short address. */
  merchantHandle: string;
  status: OrderStatus;
  unlockCode: string;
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

/** Keeps the store bounded: drops finished and stale-open orders first, oldest first. */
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

/** Snapshot of every stored order. */
export function readOrders(): Promise<Map<string, OrderRecord>> {
  const st = state();
  return serialize(st, () => readAll(st));
}

/** Read-modify-write under the store lock. `fn` may mutate the map; the result is persisted before resolving. */
export function mutateOrders<T>(fn: (orders: Map<string, OrderRecord>) => T | Promise<T>): Promise<T> {
  const st = state();
  return serialize(st, async () => {
    const orders = await readAll(st);
    const result = await fn(orders);
    prune(orders, Date.now());
    await writeAll(st, orders);
    return result;
  });
}

export function orderStoreInfo(): { mode: "file" | "memory"; file: string } {
  const st = state();
  return { mode: st.mode, file: st.file };
}
