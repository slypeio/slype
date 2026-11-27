import { findDomainByHostname, type Prisma } from "@slype/database/client"
import type { DomainServices } from "./verification"

type SharedDomainServices = Pick<DomainServices, "dashboardHostname" | "invalidateDomain">

/** Makes one hostname a verified shared domain, and returns whether this call changed its row. */
async function applySharedDomain(
  db: Prisma.TransactionClient,
  services: SharedDomainServices,
  hostname: string,
) {
  if (hostname === services.dashboardHostname) {
    console.error(`SHARED_DOMAINS skips ${hostname}, because it serves the dashboard.`)
    return false
  }

  const existing = await findDomainByHostname(db, hostname)

  if (existing && !existing.shared) {
    console.error(`SHARED_DOMAINS skips ${hostname}, because a workspace owns it.`)
    return false
  }

  if (existing?.verificationStatus === "verified") {
    return false
  }

  const now = new Date()
  const verified = {
    verificationStatus: "verified",
    verifiedAt: now,
    lastCheckedAt: now,
    failedChecks: 0,
  } as const

  if (existing) {
    await db.domain.update({ where: { id: existing.id }, data: verified })
  } else {
    await db.domain.create({ data: { ...verified, hostname, shared: true } })
  }

  // Drops the cached lookup and, in the cloud, queues the domain for the Worker's KV.
  services.invalidateDomain(hostname)

  return true
}

/**
 * Makes each hostname in `SHARED_DOMAINS` a verified shared domain, so every workspace can create
 * links on it. It runs at boot and changes only what differs, so a second boot writes nothing. A
 * hostname that a workspace owns stays that workspace's, because sharing it would hand its links
 * and clicks to everyone. It skips `markVerified`, because the TLS server is not asked: the operator
 * routes a shared hostname, such as through the Worker's route in the cloud. A hostname that fails
 * is logged and the rest still apply. Returns the hostnames this call changed.
 */
export async function applySharedDomains(
  db: Prisma.TransactionClient,
  services: SharedDomainServices,
  hostnames: string[],
) {
  const changed: string[] = []

  for (const hostname of new Set(hostnames)) {
    try {
      if (await applySharedDomain(db, services, hostname)) {
        changed.push(hostname)
      }
    } catch (error) {
      console.error(`Could not apply SHARED_DOMAINS to ${hostname}`, error)
    }
  }

  return changed
}
