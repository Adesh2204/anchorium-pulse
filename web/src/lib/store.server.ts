import { getDb, isMongoConfigured } from "./mongodb";

/**
 * Tiny append-only store for feedback, funnel events, client errors and tester-wall entries.
 * MongoDB when configured; otherwise an in-memory list (local dev only, cleared on restart).
 */
const g = globalThis as typeof globalThis & { _apStore?: Map<string, Record<string, unknown>[]> };
const mem: Map<string, Record<string, unknown>[]> = (g._apStore ??= new Map());

export async function insertDoc(collection: string, doc: Record<string, unknown>): Promise<void> {
  if (isMongoConfigured()) {
    await (await getDb()).collection(collection).insertOne({ ...doc });
    return;
  }
  const list = mem.get(collection) ?? [];
  list.push(doc);
  if (list.length > 2_000) list.shift();
  mem.set(collection, list);
}

/** Upsert by `_id` (idempotent writes such as "this funnel step already happened for this wallet"). */
export async function upsertDoc(collection: string, id: string, doc: Record<string, unknown>): Promise<void> {
  if (isMongoConfigured()) {
    await (await getDb()).collection<{ _id: string }>(collection).updateOne({ _id: id }, { $setOnInsert: { ...doc, _id: id } }, { upsert: true });
    return;
  }
  const list = mem.get(collection) ?? [];
  if (!list.some((d) => d._id === id)) list.push({ ...doc, _id: id });
  mem.set(collection, list);
}

export async function findDocs(collection: string, filter: Record<string, unknown>, limit = 200): Promise<Record<string, unknown>[]> {
  if (isMongoConfigured()) {
    return (await getDb()).collection(collection).find(filter).limit(limit).toArray() as Promise<Record<string, unknown>[]>;
  }
  return (mem.get(collection) ?? []).filter((d) => Object.entries(filter).every(([k, v]) => d[k] === v)).slice(0, limit);
}
