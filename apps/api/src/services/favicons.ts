import { type FaviconProvider, googleProvider } from "@underpin/favicon"
import { DAY_MS, HOUR_MS } from "@underpin/utils"
import { getDomain } from "tldts"
import { parseHostname } from "../lib/hostname"

interface Favicon {
  body: Uint8Array<ArrayBuffer>
  contentType: string
}

interface CacheEntry {
  favicon: Favicon | null // Null remembers a host with no usable icon, or one that failed.
  expiresAt: number
}

const FETCH_TIMEOUT_MS = 3000

// A lookup can ask twice: for the host, then for its registrable domain.
const LOOKUP_TIMEOUT_MS = 2 * FETCH_TIMEOUT_MS
const MAX_CACHE_ENTRIES = 2000
const MAX_CACHE_BYTES = 16 * 1024 * 1024
const MAX_IN_FLIGHT = 32

export const ICON_TTL_MS = DAY_MS
export const MISS_TTL_MS = HOUR_MS

/**
 * The host, then its registrable domain when that differs, so `get.sellfy.com` shows the icon of
 * `sellfy.com`. Private suffixes such as `vercel.app` count as public ones, so one site on a shared
 * host never borrows the host's icon.
 */
function getCandidateHosts(hostname: string) {
  const domain = getDomain(hostname, { allowPrivateDomains: true })

  return domain && domain !== hostname ? [hostname, domain] : [hostname]
}

async function findFirstFavicon(hostname: string, provider: FaviconProvider, signal: AbortSignal) {
  for (const host of getCandidateHosts(hostname)) {
    const favicon = await provider.find(host, signal)

    if (favicon) {
      return favicon
    }
  }

  return null
}

/**
 * Stops waiting at the deadline, even for a DNS lookup, which has no way to be cancelled. A failure
 * counts as a miss, so a site that is down is asked again only once the miss expires.
 */
async function loadFavicon(
  hostname: string,
  provider: FaviconProvider,
  timeout: number,
): Promise<Favicon | null> {
  const signal = AbortSignal.timeout(timeout)
  const deadline = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true })
  })

  try {
    const favicon = await Promise.race([findFirstFavicon(hostname, provider, signal), deadline])

    // A response body needs bytes on a plain `ArrayBuffer`, so the icon is copied once here.
    return favicon && { body: new Uint8Array(favicon.body), contentType: favicon.contentType }
  } catch {
    // The reason can quote an address, so it stays out of the log.
    return null
  }
}

export type FaviconService = ReturnType<typeof createFaviconService>

interface FaviconServiceOptions {
  /** Where icons come from. Tests pass a fake, so they never reach the network. */
  provider?: FaviconProvider
  /** The time limit for one lookup, in milliseconds. */
  timeout?: number
  now?: () => number
}

/**
 * Fetches icons from Google's favicon service through this server, so a viewer's browser never
 * contacts Google, and Google sees only a hostname, never a link's path. Icons stay in memory, and
 * a host with none is remembered too.
 */
export function createFaviconService({
  provider = googleProvider({ timeout: FETCH_TIMEOUT_MS }),
  timeout = LOOKUP_TIMEOUT_MS,
  now = Date.now,
}: FaviconServiceOptions = {}) {
  const cache = new Map<string, CacheEntry>()
  const inFlight = new Map<string, Promise<Favicon | null>>()
  let cachedBytes = 0

  function remove(hostname: string) {
    cachedBytes -= cache.get(hostname)?.favicon?.body.byteLength ?? 0
    cache.delete(hostname)
  }

  function store(hostname: string, favicon: Favicon | null) {
    const ttl = favicon ? ICON_TTL_MS : MISS_TTL_MS

    remove(hostname)
    cache.set(hostname, { favicon, expiresAt: now() + ttl })
    cachedBytes += favicon?.body.byteLength ?? 0

    // A `Map` keeps insertion order, so the first key is the oldest entry.
    for (const oldest of cache.keys()) {
      if (cache.size <= MAX_CACHE_ENTRIES && cachedBytes <= MAX_CACHE_BYTES) {
        break
      }

      remove(oldest)
    }
  }

  /** Answers with an icon, null for a host without one, or "busy" when too many loads are running. */
  async function findFavicon(value: string) {
    const hostname = parseHostname(value)

    if (!hostname) {
      return null
    }

    const cached = cache.get(hostname)

    if (cached && cached.expiresAt > now()) {
      return cached.favicon
    }

    const running = inFlight.get(hostname)

    if (running) {
      return running
    }

    if (inFlight.size >= MAX_IN_FLIGHT) {
      return "busy"
    }

    const load = loadFavicon(hostname, provider, timeout)
      .then(favicon => {
        store(hostname, favicon)

        return favicon
      })
      .finally(() => inFlight.delete(hostname))

    inFlight.set(hostname, load)

    return load
  }

  return { findFavicon }
}
