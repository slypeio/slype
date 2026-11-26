import type { DomainModel as Domain, Prisma } from "@slype/database/client"
import { chunk, HOUR_MS, MINUTE_MS } from "@underpin/utils"
import type { Analytics } from "../services/analytics/client"
import { checkVerificationRecord, isResolverHealthy } from "../services/domains/dns"
import {
  type DomainServices,
  markPending,
  markVerified,
  refreshSetupState,
} from "../services/domains/verification"

interface DomainCheckerOptions {
  db: Prisma.TransactionClient
  domains: DomainServices
  analytics?: Pick<Analytics, "track">
  batchSize?: number
  concurrency?: number
  recheckAfterMs?: number
}

const CHECK_INTERVAL_MS = 10 * MINUTE_MS

// One missing answer can be a DNS provider's bad minute, and a demoted domain stops redirecting.
const FAILED_CHECKS_BEFORE_PENDING = 2

/**
 * Looks up the DNS record of each domain that is due. A verified domain whose record is gone returns
 * to pending, and a pending domain whose record has appeared becomes verified. A verified domain
 * also gets the TLS server's latest state, such as Cloudflare's hostname and certificate status. Shared domains have
 * no workspace to prove, so they are skipped. A run lasts until no domain is due, so the recheck
 * time holds at any domain count. Returns how many domains it checked.
 */
export function createDomainChecker({
  db,
  domains,
  analytics,
  batchSize = 100,
  concurrency = 10,
  recheckAfterMs = HOUR_MS,
}: DomainCheckerOptions) {
  async function recordResult(domain: Domain, failedChecks: number) {
    await db.domain.updateMany({
      where: { id: domain.id, verificationStatus: domain.verificationStatus },
      data: { lastCheckedAt: new Date(), failedChecks },
    })
  }

  /** Runs the canary lookup once per run, and only when a run finds a record missing. */
  function createResolverProbe() {
    let probe: Promise<boolean> | undefined

    async function probeResolver() {
      const isHealthy = await isResolverHealthy(domains.resolver)

      if (!isHealthy) {
        console.warn("The DNS resolver failed its canary lookup, so no domain was demoted")
      }

      return isHealthy
    }

    return function isResolverTrusted() {
      probe ??= probeResolver()

      return probe
    }
  }

  async function checkDomain(
    domain: Domain,
    workspaceId: string,
    isResolverTrusted: () => Promise<boolean>,
  ) {
    const { hostname, verificationStatus, failedChecks } = domain
    const check = await checkVerificationRecord(domains.resolver, workspaceId, hostname)

    if (check === "unknown") {
      return recordResult(domain, failedChecks)
    }

    if (check === "found") {
      if (verificationStatus === "verified") {
        await recordResult(domain, 0)

        return refreshSetupState(db, domains, domain)
      }

      const { verified, addedToSetup } = await markVerified(db, domains, domain)

      if (verified) {
        analytics?.track({
          event: "domain_verified",
          properties: { workspaceId, domainId: domain.id, by: "check" },
        })
      }

      // A refused add is already on the row, so asking again in the same run would count it twice.
      if (addedToSetup) {
        await refreshSetupState(db, domains, domain)
      }

      return
    }

    if (verificationStatus === "pending") {
      return recordResult(domain, 0)
    }

    // A broken resolver can answer that every name is missing, which must not stop every domain.
    if (!(await isResolverTrusted())) {
      return recordResult(domain, failedChecks)
    }

    if (failedChecks + 1 < FAILED_CHECKS_BEFORE_PENDING) {
      return recordResult(domain, failedChecks + 1)
    }

    console.warn(`The DNS record for ${hostname} is gone, so the domain returned to pending`)

    return markPending(db, domains, domain)
  }

  return async function checkDueDomains() {
    const dueBefore = new Date(Date.now() - recheckAfterMs)
    const isResolverTrusted = createResolverProbe()

    // A domain whose check threw keeps its old `lastCheckedAt`, so the run must not fetch it again.
    const failedIds: string[] = []
    let checked = 0

    async function checkOrSkip(domain: Domain) {
      try {
        if (domain.workspaceId) {
          await checkDomain(domain, domain.workspaceId, isResolverTrusted)
        }
      } catch (error) {
        failedIds.push(domain.id)
        console.error(`Could not check the domain ${domain.hostname}`, error)
      }
    }

    while (true) {
      const due = await db.domain.findMany({
        where: {
          shared: false,
          workspaceId: { not: null },
          id: { notIn: failedIds },
          OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: dueBefore } }],
        },
        orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } },
        take: batchSize,
      })

      if (due.length === 0) {
        return checked
      }

      for (const group of chunk(due, concurrency)) {
        await Promise.all(group.map(checkOrSkip))
      }

      checked += due.length
    }
  }
}

/** Runs a check on a timer. A run that outlasts the interval makes the next tick skip. */
export function startDomainChecks(
  checkDueDomains: () => Promise<number>,
  intervalMs = CHECK_INTERVAL_MS,
) {
  let isRunning = false

  async function tick() {
    if (isRunning) {
      return
    }

    isRunning = true

    try {
      await checkDueDomains()
    } catch (error) {
      console.error("Could not run the domain checks", error)
    } finally {
      isRunning = false
    }
  }

  return setInterval(() => void tick(), intervalMs)
}
