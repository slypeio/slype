interface LookupCacheOptions {
  maxEntries: number
  ttlMs: number // How long a found value stays fresh.
  missTtlMs: number // How long a miss stays fresh.
  loadTimeoutMs: number // How long a load may run before it counts as failed.
}

interface CacheEntry<T> {
  value: T | null
  expiresAt: number
}

function rejectAfterTimeout<T>(promise: Promise<T>, timeoutMs: number) {
  const { promise: timeout, reject } = Promise.withResolvers<never>()
  const timer = setTimeout(() => {
    reject(new Error(`The lookup took more than ${timeoutMs} ms`))
  }, timeoutMs)

  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer)
  })
}

/**
 * Caches lookups in memory, and evicts the least recently used entry when full. An expired value
 * stays in place, so it can still answer while the database is down. A load has a time limit,
 * because a hung database never fails on its own and a visitor is waiting.
 */
export function createLookupCache<T>({
  maxEntries,
  ttlMs,
  missTtlMs,
  loadTimeoutMs,
}: LookupCacheOptions) {
  const entries = new Map<string, CacheEntry<T>>()
  let invalidations = 0

  function store(key: string, entry: CacheEntry<T>) {
    // A Map keeps insertion order, so its first key is the least recently used one.
    entries.delete(key)
    entries.set(key, entry)

    for (const oldestKey of entries.keys()) {
      if (entries.size <= maxEntries) {
        break
      }

      entries.delete(oldestKey)
    }
  }

  async function get(key: string, load: () => Promise<T | null>) {
    const entry = entries.get(key)

    if (entry && entry.expiresAt > Date.now()) {
      store(key, entry)
      return entry.value
    }

    const invalidationsAtStart = invalidations

    try {
      const value = await rejectAfterTimeout(load(), loadTimeoutMs)

      // A load that overlaps an invalidation may have read the old row, so it is not cached.
      if (invalidations === invalidationsAtStart) {
        const expiresAt = Date.now() + (value === null ? missTtlMs : ttlMs)
        store(key, { value, expiresAt })
      }

      return value
    } catch (error) {
      if (entry?.value) {
        return entry.value
      }

      throw error
    }
  }

  function invalidate(key: string) {
    invalidations += 1
    entries.delete(key)
  }

  return { get, invalidate }
}
