import type { Prisma } from "@slype/database/client"
import { DAY_MS, HOUR_MS } from "@underpin/utils"
import { MAX_ATTEMPTS } from "./kv-sync"

// Rows stay a week, so a sync problem can still be traced.
const RETENTION_MS = 7 * DAY_MS

interface OutboxPurgeOptions {
  isSyncOn: boolean
}

/**
 * Deletes old `Outbox` rows, on every install. With the KV sync on, a processed or parked row goes
 * after a week. With it off, nothing processes rows, so every row goes after a week: a later switch
 * to the cloud setup starts with a reconcile, which reads Postgres and needs none of them.
 */
export async function purgeOutbox(db: Prisma.TransactionClient, { isSyncOn }: OutboxPurgeOptions) {
  const cutoff = new Date(Date.now() - RETENTION_MS)
  const parked = { attempts: { gte: MAX_ATTEMPTS }, createdAt: { lt: cutoff } }

  await db.outbox.deleteMany({
    where: isSyncOn
      ? { OR: [{ processedAt: { lt: cutoff } }, parked] }
      : { createdAt: { lt: cutoff } },
  })
}

/** Runs `purgeOutbox` at boot and every hour. */
export function startOutboxPurge(db: Prisma.TransactionClient, options: OutboxPurgeOptions) {
  async function purge() {
    try {
      await purgeOutbox(db, options)
    } catch (error) {
      console.error("Could not delete old Outbox rows", error)
    }
  }

  void purge()

  return setInterval(() => void purge(), HOUR_MS)
}
