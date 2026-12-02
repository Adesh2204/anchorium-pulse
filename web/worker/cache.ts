/**
 * Tiny per-isolate cache with in-flight de-duplication. The Cache API is a no-op on *.workers.dev, and a warm
 * isolate serves many requests, so this is what keeps repeated reads (stats, quotes, prices) off the RPC.
 */
const store = new Map<string, { at: number; ttl: number; value: Promise<unknown> }>();

export function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && now - hit.at < hit.ttl) return hit.value as Promise<T>;
  const value = load();
  store.set(key, { at: now, ttl: ttlMs, value });
  // Failures are not cached: the next request retries.
  value.catch(() => {
    if (store.get(key)?.value === value) store.delete(key);
  });
  if (store.size > 500) {
    for (const [k, v] of store) if (now - v.at >= v.ttl) store.delete(k);
  }
  return value;
}
