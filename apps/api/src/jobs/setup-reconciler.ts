import type { Prisma } from "@slype/database/client"
import { z } from "zod"
import { createJobState } from "../lib/job-state"
import { type DomainServices, removeFromSetup } from "../services/domains/verification"

interface SetupReconcilerOptions {
  db: Prisma.TransactionClient
  domains: DomainServices
  maxLeftovers?: number
}

// The leftovers of the last run that looked sane, lowercased.
const leftoversSchema = z.object({ hostnames: z.array(z.string()) })

// A run that finds more leftovers than this is more likely reading the wrong database than
// cleaning up after failed removals, which are rare.
const MAX_LEFTOVERS = 10

/**
 * Deletes the hostnames the TLS server holds that no verified or shared domain claims, so a removal
 * that failed costs nothing for long. A setup with no list of its own, such as Caddy, has nothing to
 * reconcile.
 *
 * It fails safe in three ways. An empty or wrong database would make every hostname a leftover, so a
 * run that finds more than `maxLeftovers`, or more than half of the list, deletes nothing and warns.
 * A hostname is deleted only when it was a leftover in the previous run too, which `JobState`
 * remembers across restarts and instances. Each delete goes
 * through `removeFromSetup`, which reads the database again just before it, because a domain can be
 * verified between the listing and the delete. A domain verified in the instant after that read
 * loses its hostname, and the background check adds it again. Returns how many hostnames it deleted.
 */
export function createSetupReconciler({
  db,
  domains,
  maxLeftovers = MAX_LEFTOVERS,
}: SetupReconcilerOptions) {
  const state = createJobState(db, "hostname-cleanup", leftoversSchema, { hostnames: [] })

  async function getLeftovers(hostnames: string[]) {
    // `hostname` is citext, so `in` matches in any case.
    const claimed = await db.domain.findMany({
      where: {
        hostname: { in: hostnames },
        OR: [{ verificationStatus: "verified" }, { shared: true }],
      },
      select: { hostname: true },
    })
    const claimedHostnames = new Set(claimed.map(({ hostname }) => hostname.toLowerCase()))

    return hostnames
      .map(hostname => hostname.toLowerCase())
      .filter(hostname => !claimedHostnames.has(hostname))
  }

  return async function reconcileSetup() {
    const hostnames = await domains.setup.findHostnames()

    if (!hostnames?.length) {
      return 0
    }

    const leftovers = await getLeftovers(hostnames)

    if (
      leftovers.length > maxLeftovers ||
      (leftovers.length > 1 && leftovers.length * 2 > hostnames.length)
    ) {
      console.warn(
        `Skipped the hostname cleanup: ${leftovers.length} of ${hostnames.length} hostnames have no verified domain, which looks like the wrong database`,
      )

      return 0
    }

    const previous = new Set((await state.get()).hostnames)
    const confirmed = leftovers.filter(hostname => previous.has(hostname))
    const remaining = new Set(leftovers)
    let deleted = 0

    // Saved before the deletes, so a run that stops halfway still counts as the first sighting.
    await state.set({ hostnames: [...remaining] })

    for (const hostname of confirmed) {
      if (await removeFromSetup(db, domains, hostname)) {
        deleted += 1
        remaining.delete(hostname)
      }
    }

    if (deleted > 0) {
      // A deleted hostname starts over, so one that comes back needs two runs again.
      await state.set({ hostnames: [...remaining] })
      console.warn(`Deleted ${deleted} hostnames that no verified domain claims`)
    }

    return deleted
  }
}
