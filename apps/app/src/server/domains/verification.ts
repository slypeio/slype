import type { Prisma } from "@wend/database/client"
import type { DomainSetup } from "@wend/redirect"
import type { DnsResolver } from "~/server/domains/dns"

/** What domain code needs from the running server, so tests can replace DNS. */
export interface DomainServices {
  resolver: DnsResolver
  setup: DomainSetup
  invalidateDomain(hostname: string): void
  dashboardHostname: string
}

interface DomainRef {
  id: string
  hostname: string
}

interface VerifiedDomainRef extends DomainRef {
  verifiedAt: Date | null
}

/** Marks a pending domain verified. It does nothing when another writer got there first. */
export async function markVerified(
  db: Prisma.TransactionClient,
  services: DomainServices,
  { id, hostname }: DomainRef,
) {
  const now = new Date()
  const { count } = await db.domain.updateMany({
    where: { id, verificationStatus: "pending" },
    data: {
      verificationStatus: "verified",
      verifiedAt: now,
      lastCheckedAt: now,
      failedChecks: 0,
    },
  })

  if (count > 0) {
    services.invalidateDomain(hostname)
    await services.setup.addDomain(hostname)
  }
}

/**
 * Returns a verified domain to pending. `verifiedAt` stays set, because it marks the DNS as lost and
 * protects the domain from a takeover, even on a row that was created as verified.
 */
export async function markPending(
  db: Prisma.TransactionClient,
  services: DomainServices,
  { id, hostname, verifiedAt }: VerifiedDomainRef,
) {
  const now = new Date()
  const { count } = await db.domain.updateMany({
    where: { id, verificationStatus: "verified" },
    data: {
      verificationStatus: "pending",
      verifiedAt: verifiedAt ?? now,
      lastCheckedAt: now,
      failedChecks: 0,
    },
  })

  if (count > 0) {
    services.invalidateDomain(hostname)
    await services.setup.removeDomain(hostname)
  }
}
