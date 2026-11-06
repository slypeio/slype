import { findDomainByHostname, findLinkBySlug, type Prisma } from "@wend/database/client"
import type { LinkLookup, RedirectDomain, RedirectLink } from "../types"
import { createLookupCache } from "./lookup-cache"

interface PostgresLinkLookupOptions {
  maxEntries?: number
  ttlMs?: number
  missTtlMs?: number
}

export interface PostgresLinkLookup extends LinkLookup {
  /** Drops a cached domain. Call it after any change to the domain. */
  invalidateDomain(hostname: string): void
  /** Drops a cached link. Call it after any change to the link. */
  invalidateLink(domainId: string, slug: string): void
}

function getLinkKey(domainId: string, slug: string) {
  return `${domainId}/${slug.toLowerCase()}`
}

/**
 * Looks up domains and links in Postgres through an in-memory cache. The cache is bounded, because
 * a scanner can ask for any number of hostnames and slugs. Misses expire sooner than found values,
 * so a new link goes live quickly even in a process that was not told about it.
 */
export function createPostgresLinkLookup(
  db: Prisma.TransactionClient,
  { maxEntries = 10_000, ttlMs = 60_000, missTtlMs = 5000 }: PostgresLinkLookupOptions = {},
): PostgresLinkLookup {
  const domains = createLookupCache<RedirectDomain>({ maxEntries, ttlMs, missTtlMs })
  const links = createLookupCache<RedirectLink>({ maxEntries, ttlMs, missTtlMs })

  return {
    findDomain(hostname) {
      return domains.get(hostname.toLowerCase(), async () => {
        const domain = await findDomainByHostname(db, hostname)

        if (!domain) {
          return null
        }

        const { id, verificationStatus, rootUrl, notFoundUrl } = domain

        return { id, hostname: domain.hostname, verificationStatus, rootUrl, notFoundUrl }
      })
    },

    findLink(domain, slug) {
      return links.get(getLinkKey(domain.id, slug), async () => {
        const link = await findLinkBySlug(db, domain.id, slug)

        return link && { id: link.id, destination: link.destination, status: link.status }
      })
    },

    invalidateDomain(hostname) {
      domains.invalidate(hostname.toLowerCase())
    },

    invalidateLink(domainId, slug) {
      links.invalidate(getLinkKey(domainId, slug))
    },
  }
}
