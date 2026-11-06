import type { DomainModel as Domain, Prisma } from "@wend/database/client"
import { checkVerificationRecord, isResolverHealthy } from "~/server/domains/dns"
import { type DomainServices, markPending, markVerified } from "~/server/domains/verification"

interface DomainCheckerOptions {
  db: Prisma.TransactionClient
  domains: DomainServices
  batchSize?: number
  recheckAfterMs?: number
}

const CHECK_INTERVAL_MS = 10 * 60 * 1000

// One missing answer can be a DNS provider's bad minute, and a demoted domain stops redirecting.
const FAILED_CHECKS_BEFORE_PENDING = 2

/**
 * Looks up the DNS record of each domain that is due. A verified domain whose record is gone returns
 * to pending, and a pending domain whose record has appeared becomes verified. Shared domains have
 * no workspace to prove, so they are skipped. Returns how many domains it checked.
 */
export function createDomainChecker({
  db,
  domains,
  batchSize = 100,
  recheckAfterMs = 60 * 60 * 1000,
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
      if (verificationStatus === "pending") {
        return markVerified(db, domains, domain)
      }

      return recordResult(domain, 0)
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
    const due = await db.domain.findMany({
      where: {
        shared: false,
        OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: dueBefore } }],
      },
      orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } },
      take: batchSize,
    })

    for (const domain of due) {
      try {
        if (domain.workspaceId) {
          await checkDomain(domain, domain.workspaceId, isResolverTrusted)
        }
      } catch (error) {
        console.error(`Could not check the domain ${domain.hostname}`, error)
      }
    }

    return due.length
  }
}

/** Runs the checker on a timer. A run that outlasts the interval makes the next tick skip. */
export function startDomainChecks(checkDueDomains: () => Promise<number>) {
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

  return setInterval(() => void tick(), CHECK_INTERVAL_MS)
}
