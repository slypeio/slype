import type { Prisma } from "./.generated/client/client"

// Prisma merges `findUnique` calls made in the same tick into one query, then matches the rows to
// the calls in memory with a case-sensitive comparison. A citext match in another case comes back
// as null, so these lookups use `findFirst`, which Prisma never merges.

/** Finds a link by its slug, in any case. */
export function findLinkBySlug(db: Prisma.TransactionClient, domainId: string, slug: string) {
  return db.link.findFirst({ where: { domainId, slug } })
}

/** Finds a domain by its hostname, in any case. */
export function findDomainByHostname(db: Prisma.TransactionClient, hostname: string) {
  return db.domain.findFirst({ where: { hostname } })
}
