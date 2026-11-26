import type { KVNamespace } from "@cloudflare/workers-types"
import type { LinkLookup, RedirectDomain, WaitUntil } from "@slype/redirect"
import { getDomainKey, getLinkKey, type KvLink } from "@slype/redirect/edge"
import type { AppClient } from "./app-client"

// How long an answer from the app stays in KV. The app writes its own changes to KV without an
// expiry, so this only bounds how long a lookup that raced a change can serve the old answer.
const FILL_TTL_SECONDS = 300

// A miss stays in the isolate's memory, never in KV, so a scan of random slugs costs no KV writes.
// It is short, because a new link reaches KV within seconds and this would hide it.
const MISS_TTL_MS = 10_000
const MAX_MISSES = 1000

interface KvLinkLookupOptions {
  kv: KVNamespace
  app: Pick<AppClient, "findDomain" | "findLink">
  waitUntil: WaitUntil
  misses: MissCache
}

/** Keys the app answered "not found" for, held in memory for a few seconds. */
export function createMissCache() {
  const expiries = new Map<string, number>()

  return {
    has(key: string) {
      const expiresAt = expiries.get(key)

      if (expiresAt !== undefined && expiresAt <= Date.now()) {
        expiries.delete(key)
      }

      return expiries.has(key)
    },

    add(key: string) {
      // A Map keeps insertion order, so its first key is the oldest one.
      for (const oldestKey of expiries.keys()) {
        if (expiries.size < MAX_MISSES) {
          break
        }

        expiries.delete(oldestKey)
      }

      expiries.set(key, Date.now() + MISS_TTL_MS)
    },
  }
}

type MissCache = ReturnType<typeof createMissCache>

/**
 * Looks up domains and links in KV, and asks the app on a miss. A found answer goes back into KV
 * after the response, so the next visit skips the app. A "not found" answer stays in memory only.
 */
export function createKvLinkLookup({
  kv,
  app,
  waitUntil,
  misses,
}: KvLinkLookupOptions): LinkLookup {
  async function read<T>(key: string) {
    const value = await kv.get(key)

    return value === null ? null : (JSON.parse(value) as T)
  }

  function fill(key: string, value: object | null) {
    if (value === null) {
      misses.add(key)
      return
    }

    const task = kv
      .put(key, JSON.stringify(value), { expirationTtl: FILL_TTL_SECONDS })
      .catch((error: unknown) => {
        console.error("Could not cache a lookup in KV", error)
      })

    waitUntil(task)
  }

  return {
    async findDomain(hostname) {
      const key = getDomainKey(hostname)
      const cached = await read<RedirectDomain>(key)

      if (cached || misses.has(key)) {
        return cached
      }

      const domain = await app.findDomain(hostname)

      fill(key, domain)

      return domain
    },

    async findLink(domain, slug) {
      const key = await getLinkKey(domain.hostname, slug)
      const cached = await read<KvLink>(key)

      // A link left from an older domain with this hostname belongs to someone else.
      if (cached?.domainId === domain.id) {
        return toRedirectLink(cached)
      }

      if (!cached && misses.has(key)) {
        return null
      }

      const { link, slug: storedSlug } = await app.findLink(domain.id, slug)

      // Only the link's own key is cached. The sync never updates a key for another case of the
      // slug, so a cached copy there would outlive a block or a delete.
      if (!link) {
        fill(key, null)
      } else if (storedSlug !== null && (await getLinkKey(domain.hostname, storedSlug)) === key) {
        fill(key, link)
      }

      return link && toRedirectLink(link)
    },
  }
}

function toRedirectLink({ id, destination, status }: KvLink) {
  return { id, destination, status }
}
