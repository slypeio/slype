import type { Prisma } from "@slype/database/client"
import type { WaitUntil } from "@slype/redirect"
import { foldCase } from "@slype/redirect/edge"
import { createPostgresLinkLookup, type PostgresLinkLookup } from "@slype/redirect/postgres"

interface LinkLookupOptions {
  kvDomainSync: boolean
  waitUntil?: WaitUntil // Receives each queued write, so a caller can wait for it.
}

/**
 * Adds a domain row to `Outbox` whenever the redirect cache drops a domain. Every domain change
 * already does that, so no route needs to know about KV. The row is written after the change, so a
 * failed write leaves KV behind until the hourly reconcile.
 */
function withKvDomainSync(
  linkLookup: PostgresLinkLookup,
  db: Prisma.TransactionClient,
  waitUntil?: WaitUntil,
): PostgresLinkLookup {
  return {
    ...linkLookup,
    invalidateDomain(hostname) {
      linkLookup.invalidateDomain(hostname)

      // The action is unused on a domain row, which the sync resolves from the current row.
      const write = db.outbox
        .create({ data: { action: "upsert", hostname: foldCase(hostname), slug: null } })
        .catch((error: unknown) => {
          console.error(`Could not queue ${hostname} for KV`, error)
        })

      waitUntil?.(write)
    },
  }
}

/** The Postgres link lookup, which also queues domain changes for KV when the sync is on. */
export function createLinkLookup(
  db: Prisma.TransactionClient,
  { kvDomainSync, waitUntil }: LinkLookupOptions,
) {
  const linkLookup = createPostgresLinkLookup(db)

  return kvDomainSync ? withKvDomainSync(linkLookup, db, waitUntil) : linkLookup
}
