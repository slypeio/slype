const FORWARDED_HEADER = "x-forwarded-for"

interface PeerSource {
  requestIP(request: Request): { address: string } | null
  timeout?(request: Request, seconds: number): void
}

export interface Fetchable {
  fetch(request: Request, server?: PeerSource): Response | Promise<Response>
}

// Holds each request's TCP peer for code that receives only the request. A weak map drops the
// address with the request, so it never outlives it.
const socketAddresses = new WeakMap<Request, string>()

/**
 * Wraps a handler for `Bun.serve`, so it sees the real client. It remembers the TCP peer for
 * `findSocketAddress`, which the country lookup reads.
 *
 * `better-auth` rate limits by `x-forwarded-for`, and any client can send that header, so this
 * also sets it from the peer. With no trusted proxy, the peer replaces the header. With one, the
 * peer is appended, and `better-auth` walks the chain from the right past `trustedProxies`. A
 * client that reaches the app directly is then still the first untrusted hop, whatever it sent.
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

    if (peer) {
      socketAddresses.set(request, peer)
    }

    return handler.fetch(request, server)
  }
}

/** Returns the TCP peer of a request that went through `createFetch`, or undefined otherwise. */
export function findSocketAddress(request: Request) {
  return socketAddresses.get(request)
}
