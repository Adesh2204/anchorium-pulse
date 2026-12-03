/**
 * Tiny per-isolate cache with in-flight de-duplication. The Cache API is a no-op on *.workers.dev, and a warm
 * isolate serves many requests, so this is what keeps repeated reads (stats, quotes, prices) off the RPC.
 */
// Settled values only. Workers drop a promise that outlives the request that created it ("This promise was created by a
// request that has since ended"), so sharing an in-flight promise across requests breaks every later request.
const store = new Map<string, { at: number; ttl: number; value: unknown }>();

export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value as T;
  // Failures throw and are not cached: the next request retries.
  const value = await load();
  const now = Date.now();
  store.set(key, { at: now, ttl: ttlMs, value });
  if (store.size > 500) {
    for (const [k, v] of store) if (now - v.at >= v.ttl) store.delete(k);
  }
  return value;
}
