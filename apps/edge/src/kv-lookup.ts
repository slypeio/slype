import type { KVNamespace } from "@cloudflare/workers-types"
import type { LinkLookup, RedirectDomain, WaitUntil } from "@slype/redirect"
import { getDomainKey, getLinkKey, type KvLink } from "@slype/redirect/edge"
import type { AppClient } from "./app-client"

// How long an answer from the app stays in KV. The app writes its own changes to KV without an
// expiry, so this only bounds how long a lookup that raced a change can serve the old answer.
const FILL_TTL_SECONDS = 300

// A key the Worker filled with "not found". A missing key reads as null, so a miss needs a value.
const MISS = "null"

interface KvLinkLookupOptions {
  kv: KVNamespace
  app: Pick<AppClient, "findDomain" | "findLink">
  waitUntil: WaitUntil
}

/**
 * Looks up domains and links in KV, and asks the app on a miss. The answer, found or not, goes back
 * into KV after the response, so the next visit skips the app.
 */
export function createKvLinkLookup({ kv, app, waitUntil }: KvLinkLookupOptions): LinkLookup {
  async function read<T>(key: string) {
    const value = await kv.get(key)

    if (value === null) {
      return { found: false as const }
    }

    return { found: true as const, value: JSON.parse(value) as T | null }
  }

  function fill(key: string, value: unknown) {
    const body = value === null ? MISS : JSON.stringify(value)
    const task = kv.put(key, body, { expirationTtl: FILL_TTL_SECONDS }).catch((error: unknown) => {
      console.error("Could not cache a lookup in KV", error)
    })

    waitUntil(task)
  }

  return {
    async findDomain(hostname) {
      const key = getDomainKey(hostname)
      const cached = await read<RedirectDomain>(key)

      if (cached.found) {
        return cached.value
      }

      const domain = await app.findDomain(hostname)

      fill(key, domain)

      return domain
    },

    async findLink(domain, slug) {
      const key = await getLinkKey(domain.hostname, slug)
      const cached = await read<KvLink>(key)

      // A link left from an older domain with this hostname belongs to someone else.
      if (cached.found && (cached.value === null || cached.value.domainId === domain.id)) {
        return cached.value && toRedirectLink(cached.value)
      }

      const link = await app.findLink(domain.id, slug)

      fill(key, link)

      return link && toRedirectLink(link)
    },
  }
}

function toRedirectLink({ id, destination, status }: KvLink) {
  return { id, destination, status }
}
