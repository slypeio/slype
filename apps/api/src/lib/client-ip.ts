import { getIPFromHeader } from "@better-auth/core/utils/ip"

const FORWARDED_HEADER = "x-forwarded-for"

interface PeerSource {
  requestIP(request: Request): { address: string } | null
  timeout?(request: Request, seconds: number): void
}

export interface Fetchable {
  fetch(request: Request, server?: PeerSource): Response | Promise<Response>
}

/**
 * Wraps a handler for `Bun.serve`, so it sees the real client. `better-auth` rate limits by
 * `x-forwarded-for` and the country lookup reads it. Any client can send that header, so this sets
 * it from the TCP peer.
 *
 * With no trusted proxy, the peer replaces the header. With one, the peer is appended, and
 * `findClientIp` walks the chain from the right past `trustedProxies`, as `better-auth` does. A client
 * that reaches the app directly is then still the first untrusted hop, whatever it sent.
 *
 * The address stays in this request and the in-memory rate limiter, and is never stored.
 */
export function createFetch(handler: Fetchable, trustedProxies: string[]) {
  return function fetch(request: Request, server: PeerSource) {
    const peer = server.requestIP(request)?.address
    const forwarded = request.headers.get(FORWARDED_HEADER)

    if (!peer) {
      request.headers.delete(FORWARDED_HEADER)
    } else if (forwarded && trustedProxies.length > 0) {
      request.headers.set(FORWARDED_HEADER, `${forwarded}, ${peer}`)
    } else {
      request.headers.set(FORWARDED_HEADER, peer)
    }

    return handler.fetch(request, server)
  }
}

/**
 * Reads the client address from a request that passed through `createFetch`, with the code
 * `better-auth` uses for its rate limit. Returns null when no address can be trusted. An IPv6
 * address comes back cut to its /64 network.
 */
export function findClientIp(headers: Headers, trustedProxies: string[]) {
  const forwarded = headers.get(FORWARDED_HEADER)

  return forwarded ? getIPFromHeader(forwarded, { trustedProxies }) : null
}
