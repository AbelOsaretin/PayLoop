/**
 * Keyed in-flight request dedup + short TTL cache, for read calls that many
 * components may request at the same time (invoice lookups, token balances).
 * Concurrent callers for the same key share one in-flight promise instead of
 * firing one RPC call each; a failed load evicts its entry immediately so the
 * next call retries. A resolved entry is kept until `ttlMs` elapses or it is
 * explicitly invalidated (e.g. after the user's own write).
 */
export interface CallCache<K, V> {
  get(key: K, load: () => Promise<V>): Promise<V>;
  invalidate(key: K): void;
  clear(): void;
}

export function createCallCache<K, V>(
  ttlMs: number,
  now: () => number = Date.now,
): CallCache<K, V> {
  const entries = new Map<K, { expiresAt: number; promise: Promise<V> }>();

  return {
    get(key: K, load: () => Promise<V>): Promise<V> {
      const timestamp = now();
      const existing = entries.get(key);
      if (existing && existing.expiresAt > timestamp) {
        return existing.promise;
      }
      const promise = load();
      const entry = { expiresAt: timestamp + ttlMs, promise };
      entries.set(key, entry);
      promise.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      return promise;
    },
    invalidate(key: K): void {
      entries.delete(key);
    },
    clear(): void {
      entries.clear();
    },
  };
}
