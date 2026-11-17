import { lookup } from "node:dns/promises"
import { BlockList, isIP } from "node:net"
import { DAY_MS, HOUR_MS } from "@underpin/utils"
import { parseHostname } from "../lib/hostname"

export interface Favicon {
  body: Uint8Array<ArrayBuffer>
  contentType: string
}

/** The network, kept apart so tests never reach it. */
export interface FaviconTransport {
  resolve(hostname: string): Promise<string[]>
  /** Asks `address` for `url`, whatever the URL's hostname resolves to by now. */
  request(url: URL, address: string, signal: AbortSignal): Promise<Response>
}

interface CacheEntry {
  favicon: Favicon | null // Null remembers a host with no usable icon.
  expiresAt: number
}

const FETCH_TIMEOUT_MS = 3000
const MAX_REDIRECTS = 3
const MAX_ICON_BYTES = 128 * 1024
const MAX_CACHE_ENTRIES = 2000
const MAX_CACHE_BYTES = 16 * 1024 * 1024
const MAX_IN_FLIGHT = 32
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export const ICON_TTL_MS = DAY_MS
export const MISS_TTL_MS = HOUR_MS

const PRIVATE_RANGES: [string, number, "ipv4" | "ipv6"][] = [
  ["0.0.0.0", 8, "ipv4"], // This network.
  ["10.0.0.0", 8, "ipv4"], // Private.
  ["100.64.0.0", 10, "ipv4"], // Carrier-grade NAT.
  ["127.0.0.0", 8, "ipv4"], // Loopback.
  ["169.254.0.0", 16, "ipv4"], // Link-local, which holds the cloud metadata address.
  ["172.16.0.0", 12, "ipv4"], // Private.
  ["192.0.0.0", 24, "ipv4"], // Protocol assignments.
  ["192.0.2.0", 24, "ipv4"], // Documentation.
  ["192.168.0.0", 16, "ipv4"], // Private.
  ["198.18.0.0", 15, "ipv4"], // Benchmarking.
  ["198.51.100.0", 24, "ipv4"], // Documentation.
  ["203.0.113.0", 24, "ipv4"], // Documentation.
  ["224.0.0.0", 4, "ipv4"], // Multicast.
  ["240.0.0.0", 4, "ipv4"], // Reserved, and broadcast.
  ["::", 96, "ipv6"], // Unspecified, loopback and the old IPv4-compatible form.
  ["64:ff9b::", 96, "ipv6"], // NAT64, which embeds an IPv4 address.
  ["64:ff9b:1::", 48, "ipv6"], // Local-use NAT64, which embeds one too.
  ["100::", 64, "ipv6"], // Discard.
  ["2001::", 23, "ipv6"], // Protocol assignments, which hold Teredo.
  ["2001:db8::", 32, "ipv6"], // Documentation.
  ["2002::", 16, "ipv6"], // 6to4, which embeds an IPv4 address.
  ["fc00::", 7, "ipv6"], // Unique local.
  ["fe80::", 10, "ipv6"], // Link-local.
  ["fec0::", 10, "ipv6"], // Old site-local.
  ["ff00::", 8, "ipv6"], // Multicast.
]

const privateAddresses = new BlockList()

for (const [network, prefix, family] of PRIVATE_RANGES) {
  privateAddresses.addSubnet(network, prefix, family)
}

/** Whether an address is on the public internet. The check also covers IPv4-mapped IPv6. */
export function isPublicAddress(address: string) {
  const version = isIP(address)

  return version !== 0 && !privateAddresses.check(address, version === 4 ? "ipv4" : "ipv6")
}

// The redirect is followed here, so a hop can never reach an address nobody checked. The TLS
// certificate is still checked against the hostname, and pooled sockets stay off so one host's
// connection never serves another.
export const networkTransport: FaviconTransport = {
  async resolve(hostname) {
    const addresses = await lookup(hostname, { all: true })

    return addresses.map(({ address }) => address)
  },

  request(url, address, signal) {
    const target = new URL(url)
    target.hostname = isIP(address) === 6 ? `[${address}]` : address

    return fetch(target, {
      redirect: "manual",
      keepalive: false,
      // Bun inflates a gzip body despite `accept-encoding: identity`, before any size check, so
      // a small compressed bomb would expand to gigabytes in memory. The raw bytes fail the
      // image check instead.
      decompress: false,
      tls: { serverName: url.hostname },
      headers: { host: url.host, accept: "image/*", "accept-encoding": "identity" },
      signal,
    })
  },
}

/** Whether a URL may be fetched at all: a plain web address on a public name, on a default port. */
function isFetchableUrl({ protocol, port, username, password, hostname }: URL) {
  const isWeb = protocol === "https:" || protocol === "http:"

  return isWeb && !port && !username && !password && parseHostname(hostname) === hostname
}

/** One address of each family, IPv4 first, because a server may have no route to IPv6. */
function pickAddresses(addresses: string[]) {
  const ipv4 = addresses.find(address => isIP(address) === 4)
  const ipv6 = addresses.find(address => isIP(address) === 6)

  return [ipv4, ipv6].filter(address => address !== undefined)
}

/**
 * Asks for a URL only when every address its name resolves to is public, then pins the request to
 * those addresses, so a name that changes after this check cannot reach an inner one.
 */
async function requestPublicUrl(url: URL, transport: FaviconTransport, signal: AbortSignal) {
  if (!isFetchableUrl(url)) {
    return
  }

  const addresses = await transport.resolve(url.hostname)

  if (!addresses.every(isPublicAddress)) {
    return
  }

  const [first, second] = pickAddresses(addresses)

  if (!first) {
    return
  }

  try {
    return await transport.request(url, first, signal)
  } catch (error) {
    if (!second) {
      throw error
    }

    return transport.request(url, second, signal)
  }
}

/** Reads a body up to the size limit. A bigger one is dropped, however its length was declared. */
async function readBody(response: Response) {
  if (Number(response.headers.get("content-length")) > MAX_ICON_BYTES) {
    return
  }

  const reader = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let size = 0

  while (reader) {
    const { done, value } = await reader.read()

    if (done) {
      return Buffer.concat(chunks)
    }

    size += value.byteLength

    if (size > MAX_ICON_BYTES) {
      await reader.cancel()

      return
    }

    chunks.push(value)
  }
}

function startsWith(body: Uint8Array, bytes: number[], offset = 0) {
  return bytes.every((byte, index) => body[offset + index] === byte)
}

/**
 * Names a raster image from its first bytes, because a server's own content type can say anything.
 * An SVG can carry script, so it counts as no image at all.
 */
export function findImageType(body: Uint8Array) {
  if (startsWith(body, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png"
  }

  if (startsWith(body, [0x00, 0x00, 0x01, 0x00])) {
    return "image/x-icon"
  }

  if (startsWith(body, [0x47, 0x49, 0x46, 0x38])) {
    return "image/gif"
  }

  if (startsWith(body, [0xff, 0xd8, 0xff])) {
    return "image/jpeg"
  }

  if (startsWith(body, [0x52, 0x49, 0x46, 0x46]) && startsWith(body, [0x57, 0x45, 0x42, 0x50], 8)) {
    return "image/webp"
  }
}

async function fetchFavicon(hostname: string, transport: FaviconTransport, signal: AbortSignal) {
  let url = new URL(`https://${hostname}/favicon.ico`)

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await requestPublicUrl(url, transport, signal)

    if (!response) {
      return null
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location")
      const next = location ? URL.parse(location, url) : null

      await response.body?.cancel()

      if (!next) {
        return null
      }

      url = next
      continue
    }

    if (!response.ok) {
      await response.body?.cancel()

      return null
    }

    const body = await readBody(response)
    const contentType = body && findImageType(body)

    return body && contentType ? { body, contentType } : null
  }

  return null
}

/** Stops waiting at the deadline, even for a DNS lookup, which has no way to be cancelled. */
async function loadFavicon(hostname: string, transport: FaviconTransport) {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  const deadline = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true })
  })

  try {
    return await Promise.race([fetchFavicon(hostname, transport, signal), deadline])
  } catch {
    // The reason can quote an address, and a failure only means no icon until the miss expires.
    return null
  }
}

export type FaviconService = ReturnType<typeof createFaviconService>

/**
 * Fetches a site's own `/favicon.ico`, so a destination's hostname never leaves this server for a
 * third party. Icons stay in memory, and a host with none is remembered too.
 */
export function createFaviconService(transport = networkTransport, now = Date.now) {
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

    const load = loadFavicon(hostname, transport)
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
