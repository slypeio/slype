import { resolveClientIp } from "@underpin/utils/http"

const FORWARDED_HEADER = "x-forwarded-for"

// The `TRUSTED_PROXIES` entry that trusts `cf-connecting-ip` from a Cloudflare address.
const CLOUDFLARE_ENTRY = "cloudflare"

interface PeerSource {
  requestIP(request: Request): { address: string } | null
  timeout?(request: Request, seconds: number): void
}

export interface Fetchable {
  fetch(request: Request, server?: PeerSource): Response | Promise<Response>
}

// Holds each request's client for code that receives only the request. A weak map drops the
// address with the request, so it never outlives it.
const clientAddresses = new WeakMap<Request, string>()

/**
 * Splits `TRUSTED_PROXIES` into the proxy addresses and the `cloudflare` entry. That entry trusts
 * `cf-connecting-ip` only when the hop that reached the first trusted proxy, or the TCP peer when
 * no proxy is trusted, sits in Cloudflare's published ranges.
 */
function parseTrustedProxies(entries: string[]) {
  const proxies = entries.filter(entry => entry.toLowerCase() !== CLOUDFLARE_ENTRY)

  return { proxies, cloudflare: proxies.length < entries.length }
}

/**
 * Wraps a handler for `Bun.serve`, so it sees the real client. It finds the client once, from the
 * TCP peer and the headers the trusted proxies wrote, and remembers it for `findClientAddress`,
 * which the country lookup reads.
 *
 * `better-auth` rate limits by `x-forwarded-for`, and any client can send that header, so this
 * replaces it with the client alone. A client that reaches the app directly is then still the
 * client, whatever it sent.
 *
 * The address stays in this request and the in-memory rate limiter, and is never stored.
 */
export function createFetch(handler: Fetchable, trustedProxies: string[]) {
  const { proxies, cloudflare } = parseTrustedProxies(trustedProxies)

  return function fetch(request: Request, server: PeerSource) {
    const client = resolveClientIp(request.headers, {
      trust: cloudflare ? "cloudflare" : undefined,
      trustedProxies: proxies,
      socketAddress: server.requestIP(request)?.address,
    })

    if (client) {
      request.headers.set(FORWARDED_HEADER, client.ip)
      clientAddresses.set(request, client.ip)
    } else {
      request.headers.delete(FORWARDED_HEADER)
    }

    return handler.fetch(request, server)
  }
}

/** Returns the client of a request that went through `createFetch`, or undefined otherwise. */
export function findClientAddress(request: Request) {
  return clientAddresses.get(request)
}
