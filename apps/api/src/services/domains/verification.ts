import type { Prisma } from "@slype/database/client"
import type { DomainSetup } from "@slype/redirect"
import type { DnsResolver } from "./dns"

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
      // The TLS server drops the hostname below, so its last report no longer holds.
      setupStatus: null,
      setupDetail: null,
    },
  })

  if (count > 0) {
    services.invalidateDomain(hostname)
    await services.setup.removeDomain(hostname)
  }
}

/**
 * Asks the TLS server how a verified domain stands and stores the answer for the dashboard. A server
 * that lost the hostname, or never got it because an earlier call failed, gets it again. A setup
 * with nothing to report, such as Caddy, leaves the row alone. The status never gates redirects: the
 * TLS server serves a hostname only once it is ready, whatever the row says.
 */
export async function refreshSetupState(
  db: Prisma.TransactionClient,
  services: DomainServices,
  { id, hostname }: DomainRef,
) {
  let state = await services.setup.findState(hostname)

  if (!state) {
    return
  }

  if (state.status === "missing") {
    await services.setup.addDomain(hostname)
    state = await services.setup.findState(hostname)
  }

  // A hostname just created may not be listed yet, which counts as pending.
  await db.domain.updateMany({
    where: { id, verificationStatus: "verified" },
    data: {
      setupStatus: state?.status === "verified" ? "verified" : "pending",
      setupDetail: state?.detail ?? null,
    },
  })
}
