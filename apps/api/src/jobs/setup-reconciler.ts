import type { Prisma } from "@slype/database/client"
import type { DomainServices } from "../services/domains/verification"

interface SetupReconcilerOptions {
  db: Prisma.TransactionClient
  domains: DomainServices
}

/**
 * Deletes every hostname the TLS server holds that no verified or shared domain claims, so a removal
 * that failed costs nothing for long. The server's list is read before the database: a domain is
 * marked verified before its hostname is added, so a hostname in the list always has its row by
 * then. A setup with no list of its own, such as Caddy, has nothing to reconcile. Returns how many
 * hostnames it deleted.
 */
export function createSetupReconciler({ db, domains }: SetupReconcilerOptions) {
  return async function reconcileSetup() {
    const hostnames = await domains.setup.findHostnames()

    if (!hostnames?.length) {
      return 0
    }

    // `hostname` is citext, so `in` matches in any case.
    const claimed = await db.domain.findMany({
      where: {
        hostname: { in: hostnames },
        OR: [{ verificationStatus: "verified" }, { shared: true }],
      },
      select: { hostname: true },
    })
    const claimedHostnames = new Set(claimed.map(({ hostname }) => hostname.toLowerCase()))
    const orphans = hostnames.filter(hostname => !claimedHostnames.has(hostname.toLowerCase()))
    let deleted = 0

    for (const hostname of orphans) {
      try {
        await domains.setup.removeDomain(hostname)
        deleted += 1
      } catch (error) {
        console.error(`Could not delete the leftover hostname ${hostname}`, error)
      }
    }

    if (deleted > 0) {
      console.warn(`Deleted ${deleted} hostnames that no verified domain claims`)
    }

    return deleted
  }
}
