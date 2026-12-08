import type { DomainModel, Prisma } from "@slype/database/client"
import type { DomainSetup } from "@slype/redirect"
import type { DnsResolver } from "./dns"

/** What domain code needs from the running server, so tests can replace DNS. */
export interface DomainServices {
  resolver: DnsResolver
  setup: DomainSetup
  invalidateDomain(hostname: string): void
  dashboardHostname: string
}

type DomainRef = Pick<DomainModel, "id" | "hostname">

/** The domains that hold their hostname on the TLS server: every verified and every shared one. */
export const CLAIMED_DOMAINS = {
  OR: [{ verificationStatus: "verified" }, { shared: true }],
} satisfies Prisma.DomainWhereInput

/** The columns of a domain that has just been verified, by its owner or as a shared domain. */
export function getVerifiedColumns() {
  const now = new Date()

  return {
    verificationStatus: "verified",
    verifiedAt: now,
    lastCheckedAt: now,
    failedChecks: 0,
  } as const
}

// After this many refusals in a row, the domain screen stops promising that a retry will fix it.
const SETUP_FAILURES_BEFORE_GIVING_UP = 3

/**
 * What the domain screen says after the TLS server refused a hostname `failures` times in a row. The
 * background check keeps trying, but after a few refusals the owner most likely has to act.
 */
export function getSetupFailureDetail(failures: number, reason: string) {
  if (failures < SETUP_FAILURES_BEFORE_GIVING_UP) {
    return `Setup failed (attempt ${failures}): ${reason} Slype tries again at the next hourly check.`
  }

  return `Setup failed ${failures} times in a row: ${reason} Check the CNAME record, then check the status again.`
}

function describeError(error: unknown) {
  const message = error instanceof Error ? error.message.trim() : ""

  if (!message) {
    return "The TLS server gave no reason."
  }

  return /[.!?]$/.test(message) ? message : `${message}.`
}

/**
 * Gives a verified domain to the TLS server, and returns whether it took the hostname. The row is
 * already committed as verified, so a refusal must not fail the caller's request: it is logged,
 * shown on the row with the server's reason and the attempt count, and the background check tries
 * again.
 */
export async function addToSetup(
  db: Prisma.TransactionClient,
  services: DomainServices,
  { id, hostname }: DomainRef,
) {
  try {
    await services.setup.addDomain(hostname)

    return true
  } catch (error) {
    console.error(`Could not give ${hostname} to the TLS server`, error)

    const row = await db.domain.findFirst({
      where: { id, verificationStatus: "verified" },
      select: { setupFailures: true },
    })

    if (row) {
      const failures = row.setupFailures + 1

      await db.domain.updateMany({
        where: { id, verificationStatus: "verified" },
        data: {
          setupStatus: "pending",
          setupDetail: getSetupFailureDetail(failures, describeError(error)),
          setupFailures: failures,
        },
      })
    }

    return false
  }
}

/**
 * Takes a hostname off the TLS server after its row went pending or was deleted, and returns whether
 * it did. Another workspace may have taken the hostname over and verified it in the meantime, and
 * its hostname must stay. A refusal is logged, and the setup reconciler retries the removal later.
 */
export async function removeFromSetup(
  db: Prisma.TransactionClient,
  services: DomainServices,
  hostname: string,
) {
  const claims = await db.domain.count({ where: { hostname, ...CLAIMED_DOMAINS } })

  if (claims > 0) {
    return false
  }

  try {
    await services.setup.removeDomain(hostname)

    return true
  } catch (error) {
    console.error(`Could not take ${hostname} off the TLS server`, error)

    return false
  }
}

interface WorkspaceDomainRef {
  id: string
  workspaceId: string
  hostname: string
}

/**
 * Deletes a domain row with its links and clicks, then takes its hostname off the TLS server. A
 * request that lost a race to another delete matches no row, and then it leaves the hostname alone:
 * a new owner may hold it by now. Returns whether this call deleted the row.
 */
export async function deleteDomainRow(
  db: Prisma.TransactionClient,
  services: DomainServices,
  { id, workspaceId, hostname }: WorkspaceDomainRef,
) {
  const { count } = await db.domain.deleteMany({ where: { id, workspaceId } })

  if (count === 0) {
    return false
  }

  services.invalidateDomain(hostname)
  await removeFromSetup(db, services, hostname)

  return true
}

/**
 * Marks a pending domain verified and gives it to the TLS server. It does nothing when another
 * writer got there first. Returns whether this call verified the domain, and whether the TLS server
 * took its hostname.
 */
export async function markVerified(
  db: Prisma.TransactionClient,
  services: DomainServices,
  { id, hostname }: DomainRef,
) {
  const { count } = await db.domain.updateMany({
    where: { id, verificationStatus: "pending" },
    data: getVerifiedColumns(),
  })

  if (count > 0) {
    services.invalidateDomain(hostname)
    return { verified: true, addedToSetup: await addToSetup(db, services, { id, hostname }) }
  }

  return { verified: false, addedToSetup: false }
}

/**
 * Returns a verified domain to pending. `verifiedAt` stays set, because it marks the DNS as lost and
 * protects the domain from a takeover, even on a row that was created as verified.
 */
export async function markPending(
  db: Prisma.TransactionClient,
  services: DomainServices,
  { id, hostname, verifiedAt }: Pick<DomainModel, "id" | "hostname" | "verifiedAt">,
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
      setupFailures: 0,
    },
  })

  if (count > 0) {
    services.invalidateDomain(hostname)
    await removeFromSetup(db, services, hostname)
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
    // The row may have gone pending or been deleted since the caller loaded it, and a hostname added
    // for it now would be an orphan. The reconciler catches the narrow race this check leaves.
    const isStillVerified = await db.domain.count({ where: { id, verificationStatus: "verified" } })

    if (!isStillVerified) {
      return
    }

    // A refusal is already on the row, with the reason and the attempt count.
    if (!(await addToSetup(db, services, { id, hostname }))) {
      return
    }

    state = await services.setup.findState(hostname)
  }

  // A hostname just created may not be listed yet, which counts as pending.
  await db.domain.updateMany({
    where: { id, verificationStatus: "verified" },
    data: {
      setupStatus: state?.status === "verified" ? "verified" : "pending",
      setupDetail: state?.detail ?? null,
      setupFailures: 0,
    },
  })
}
