import type { Hono } from "hono"

const FORWARDED_HEADER = "x-forwarded-for"

interface PeerSource {
  requestIP(request: Request): { address: string } | null
}

/**
 * Wraps the app for `Bun.serve`, so `better-auth` rate limits by the real client. It reads
 * `x-forwarded-for`, which any client can send, so this sets the header from the TCP peer.
 *
 * With no trusted proxy, the peer replaces the header. With one, the peer is appended, and
 * `better-auth` walks the chain from the right past `trustedProxies`. A client that reaches the
 * app directly is then still the first untrusted hop, whatever it sent.
 *
 * The address stays in this request and the in-memory rate limiter, and is never stored.
 */
export function createFetch(app: Hono, trustedProxies: string[]) {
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

    return app.fetch(request)
  }
}
