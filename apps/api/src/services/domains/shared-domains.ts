import { findDomainByHostname, type Prisma } from "@slype/database/client"

interface SharedDomainOptions {
  hostnames: string[]
  dashboardHostname: string
  invalidateDomain: (hostname: string) => void
}

/**
 * Makes each hostname in `SHARED_DOMAINS` a verified shared domain, so every workspace can create
 * links on it. It runs at boot and changes only what differs, so a second boot writes nothing. A
 * hostname that a workspace owns stays that workspace's, because sharing it would hand its links
 * and clicks to everyone. The TLS server is not asked: the hostname is served by the operator's own
 * setup, such as the Worker's route in the cloud. Returns the hostnames this call changed.
 */
export async function applySharedDomains(
  db: Prisma.TransactionClient,
  { hostnames, dashboardHostname, invalidateDomain }: SharedDomainOptions,
) {
  const changed: string[] = []

  for (const hostname of new Set(hostnames)) {
    if (hostname === dashboardHostname) {
      console.error(`SHARED_DOMAINS skips ${hostname}, because it serves the dashboard.`)
      continue
    }

    const existing = await findDomainByHostname(db, hostname)

    if (existing && !existing.shared) {
      console.error(`SHARED_DOMAINS skips ${hostname}, because a workspace owns it.`)
      continue
    }

    if (existing?.verificationStatus === "verified") {
      continue
    }

    const now = new Date()

    if (existing) {
      await db.domain.update({
        where: { id: existing.id },
        data: { verificationStatus: "verified", verifiedAt: now, lastCheckedAt: now },
      })
    } else {
      await db.domain.create({
        data: {
          hostname,
          shared: true,
          verificationStatus: "verified",
          verifiedAt: now,
          lastCheckedAt: now,
        },
      })
    }

    // Drops the cached lookup and, in the cloud, queues the domain for the Worker's KV.
    invalidateDomain(hostname)
    changed.push(hostname)
  }

  return changed
}
