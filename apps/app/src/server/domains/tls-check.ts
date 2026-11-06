import { findDomainByHostname, type Prisma } from "@wend/database/client"
import { parseHostname } from "~/server/domains/hostname"

// Under `.well-known`, because this path answers on every host and must not collide with a slug.
export const TLS_CHECK_PATH = "/.well-known/wend/tls-check"

/**
 * Answers Caddy's `ask` request. Caddy issues a certificate only on a 2xx, so every other answer,
 * including a server error, refuses. The endpoint needs no credentials, because it reveals only
 * what a TLS handshake reveals, and a pending claim looks the same as an unknown hostname. It reads
 * the database and not the lookup cache, which can hold a stale status.
 */
export async function handleTlsCheck(db: Prisma.TransactionClient, domain = "") {
  const hostname = parseHostname(domain)

  if (!hostname) {
    return new Response("Invalid domain", { status: 400 })
  }

  const found = await findDomainByHostname(db, hostname)

  if (found?.verificationStatus !== "verified") {
    return new Response("Not a verified domain", { status: 404 })
  }

  return new Response("OK")
}
