import { createHash } from "node:crypto"
import { findDomainByHostname, type OutboxModel, type Prisma } from "@slype/database/client"
import {
  getDomainKey,
  getLinkKey,
  getLinkKeyPrefix,
  type KvLink,
  toKvDomain,
  toKvLink,
} from "@slype/redirect/edge"
import { HOUR_MS, MINUTE_MS } from "@underpin/utils"
import { z } from "zod"
import { createJobState, type JobState } from "../lib/job-state"
import { type KvEntry, KvRefusedKeysError, type KvStore } from "../services/cloudflare/kv"

const BATCH_SIZE = 1000
// A domain row is written outside the domain's transaction, so it can be lost. The reconcile
// repairs anything a lost, failed or parked row left behind.
const RECONCILE_INTERVAL_MS = HOUR_MS
const RECONCILE_RETRY_MS = 5 * MINUTE_MS
const MAX_ERROR_LENGTH = 1000

/** A row that failed this often waits for the next reconcile, so later rows keep flowing. */
export const MAX_ATTEMPTS = 5

// When the reconcile is due next, and when it may retry after a failure, in epoch milliseconds.
const reconcileTimesSchema = z.object({ dueAt: z.number(), retryAt: z.number() })

type ReconcileTimes = z.infer<typeof reconcileTimesSchema>

interface KvSyncOptions {
  db: Prisma.TransactionClient
  kv: KvStore
}

interface KvSyncJobOptions extends KvSyncOptions {
  /** Where the reconcile keeps its times. Defaults to the `kv-reconcile` row in `JobState`. */
  reconcileState?: Pick<JobState<ReconcileTimes>, "get" | "set">
}

/** A KV write: a value to put, or null to delete the key. */
type KvChanges = Map<string, string | null>

/** A short hash of a value, kept in the key's KV metadata so a reconcile can skip unchanged keys. */
function hashValue(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 16)
}

function toEntry(key: string, value: string): KvEntry {
  return { key, value, metadata: { hash: hashValue(value) } }
}

function isKvLink(payload: Prisma.JsonValue): payload is Prisma.JsonObject & KvLink {
  return typeof payload === "object" && payload !== null && "destination" in payload
}

/**
 * Returns the rows whose keys Cloudflare refused, several rows of one link included. It returns
 * none when the failure was not a refusal, or when a refused key belongs to no row, such as a link
 * of a deleted domain, so the whole batch counts as failed.
 */
function getRefusedRowIds(error: unknown, rowKeys: Map<OutboxModel["id"], string>) {
  if (!(error instanceof KvRefusedKeysError)) {
    return []
  }

  const refused = new Set(error.keys)
  const owned = new Set(rowKeys.values())

  if ([...refused].some(key => !owned.has(key))) {
    return []
  }

  return [...rowKeys].filter(([, key]) => refused.has(key)).map(([id]) => id)
}

/**
 * Applies the changes in `Outbox` to the Worker's KV namespace, oldest first. A link row carries the
 * value to write. A domain row (no slug) carries nothing, and the current row is read instead,
 * because the routes that change a domain write it outside a transaction.
 */
export function createKvSync({
  db,
  kv,
  reconcileState = createJobState(db, "kv-reconcile", reconcileTimesSchema, {
    dueAt: 0,
    retryAt: 0,
  }),
}: KvSyncJobOptions) {
  async function collectChanges(rows: OutboxModel[]) {
    const changes: KvChanges = new Map()
    const rowKeys = new Map<OutboxModel["id"], string>()
    const removedHostnames = new Set<string>()

    for (const row of rows) {
      if (row.slug === null) {
        const domain = await findDomainByHostname(db, row.hostname)
        const key = getDomainKey(row.hostname)

        rowKeys.set(row.id, key)
        changes.set(key, domain && JSON.stringify(toKvDomain(domain)))

        if (domain) {
          removedHostnames.delete(key)
        } else {
          removedHostnames.add(key)
        }

        continue
      }

      const key = await getLinkKey(row.hostname, row.slug)
      const { payload } = row

      rowKeys.set(row.id, key)
      changes.set(
        key,
        row.action === "upsert" && isKvLink(payload) ? JSON.stringify(toKvLink(payload)) : null,
      )
    }

    // A deleted domain's links went with it, so their keys go too.
    for (const hostname of removedHostnames) {
      for (const { name: key } of await kv.listKeys(getLinkKeyPrefix(hostname))) {
        if (!changes.get(key)) {
          changes.set(key, null)
        }
      }
    }

    return { changes, rowKeys }
  }

  async function applyChanges(changes: KvChanges) {
    const entries: KvEntry[] = []
    const deletions: string[] = []

    for (const [key, value] of changes) {
      if (value === null) {
        deletions.push(key)
      } else {
        entries.push(toEntry(key, value))
      }
    }

    const refused: string[] = []

    // Both calls run even when one refuses keys, so every key that was accepted is really written.
    for (const write of [() => kv.deleteMany(deletions), () => kv.putMany(entries)]) {
      try {
        await write()
      } catch (error) {
        if (!(error instanceof KvRefusedKeysError)) {
          throw error
        }

        refused.push(...error.keys)
      }
    }

    if (refused.length > 0) {
      throw new KvRefusedKeysError(refused)
    }
  }

  async function markFailed(ids: OutboxModel["id"][], error: unknown) {
    const message = error instanceof Error ? error.message : String(error)

    await db.outbox.updateMany({
      where: { id: { in: ids } },
      data: { attempts: { increment: 1 }, lastError: message.slice(0, MAX_ERROR_LENGTH) },
    })
  }

  async function markProcessed(ids: OutboxModel["id"][]) {
    await db.outbox.updateMany({ where: { id: { in: ids } }, data: { processedAt: new Date() } })
  }

  /**
   * Syncs one batch, and returns how many rows it took. When Cloudflare refuses some keys, only
   * their rows count a failed attempt and the rest are done, so one bad key cannot park its whole
   * batch. Any other failure counts against every row. A row that failed `MAX_ATTEMPTS` times is
   * parked until the next reconcile.
   */
  async function syncOutbox() {
    const rows = await db.outbox.findMany({
      where: { processedAt: null, attempts: { lt: MAX_ATTEMPTS } },
      orderBy: { id: "asc" },
      take: BATCH_SIZE,
    })
    const ids = rows.map(row => row.id)
    let rowKeys = new Map<OutboxModel["id"], string>()

    if (rows.length === 0) {
      return 0
    }

    try {
      const collected = await collectChanges(rows)

      rowKeys = collected.rowKeys
      await applyChanges(collected.changes)
    } catch (error) {
      const failedIds = getRefusedRowIds(error, rowKeys)

      if (failedIds.length > 0) {
        await markFailed(failedIds, error)
        await markProcessed(ids.filter(id => !failedIds.includes(id)))
      } else {
        await markFailed(ids, error)
      }

      throw error
    }

    await markProcessed(ids)

    return rows.length
  }

  /** Says whether any row is parked, so the loop can reconcile without waiting for the hour. */
  async function hasParkedRows() {
    const count = await db.outbox.count({
      where: { processedAt: null, attempts: { gte: MAX_ATTEMPTS } },
    })

    return count > 0
  }

  const reconcileWhenDue = createReconcileScheduler({
    reconcile: () => reconcileKv({ db, kv }),
    hasParkedRows,
    state: reconcileState,
  })

  /**
   * One scheduled run: syncs batches until one comes back short, then reconciles if that is due.
   * A failed sync throws, and the job runner retries it with a growing wait, so an outage at
   * Cloudflare does not flood the log. A failed reconcile never fails the run.
   */
  async function run() {
    while ((await syncOutbox()) === BATCH_SIZE) {
      // A full batch leaves more rows, so the next one runs at once.
    }

    await reconcileWhenDue()
  }

  /** Makes the next run reconcile, as an instance does when it starts. */
  async function requestReconcile() {
    await reconcileState.set({ dueAt: 0, retryAt: 0 })
  }

  return { syncOutbox, hasParkedRows, run, requestReconcile }
}

interface ReconcileSchedulerOptions {
  reconcile: () => Promise<unknown>
  hasParkedRows: () => Promise<boolean>
  state: Pick<JobState<ReconcileTimes>, "get" | "set">
  now?: () => number
}

/**
 * Decides when the reconcile runs: when `requestReconcile` asks, an hour after each success, and
 * early when a row is parked. After a failure it waits 5 minutes even with parked rows, because
 * during a KV outage every row parks, and a full reconcile every 2 seconds would only fail again.
 * The times live in `state`, so every instance follows one schedule.
 */
export function createReconcileScheduler({
  reconcile,
  hasParkedRows,
  state,
  now = Date.now,
}: ReconcileSchedulerOptions) {
  return async function reconcileWhenDue() {
    const { dueAt, retryAt } = await state.get()

    if (now() < retryAt || (now() < dueAt && !(await hasParkedRows()))) {
      return
    }

    try {
      await reconcile()
    } catch (error) {
      const nextAt = now() + RECONCILE_RETRY_MS

      await state.set({ dueAt: nextAt, retryAt: nextAt })
      console.error("Could not reconcile KV, will retry in 5 minutes", error)

      return
    }

    await state.set({ dueAt: now() + RECONCILE_INTERVAL_MS, retryAt: 0 })
  }
}

/**
 * Makes KV match Postgres. It writes every domain and link whose value changed since its last
 * write, deletes every other key, and marks the parked rows done. A key's metadata holds a hash of
 * its value, so an unchanged key costs a list entry and no write. It runs at boot, every hour, and
 * from `bun run kv:backfill` for the first deploy. Pending rows stay: a pending row is never newer
 * than what this reads, so applying it afterwards changes nothing that a later row would not.
 */
export async function reconcileKv({ db, kv }: KvSyncOptions) {
  const startedAt = new Date()
  const domains = await db.domain.findMany()
  const hostnames = new Map(domains.map(domain => [domain.id, domain.hostname]))
  const links = await db.link.findMany()
  const entries: KvEntry[] = domains.map(domain =>
    toEntry(getDomainKey(domain.hostname), JSON.stringify(toKvDomain(domain))),
  )

  for (const link of links) {
    const hostname = hostnames.get(link.domainId) ?? ""

    entries.push(toEntry(await getLinkKey(hostname, link.slug), JSON.stringify(toKvLink(link))))
  }

  const stored = new Map((await kv.listKeys("")).map(({ name, hash }) => [name, hash]))
  const keep = new Set(entries.map(({ key }) => key))
  const stale = [...stored.keys()].filter(key => !keep.has(key))
  const changed = entries.filter(({ key, metadata }) => stored.get(key) !== metadata?.hash)

  if (stale.length > 0) {
    await kv.deleteMany(stale)
  }

  if (changed.length > 0) {
    await kv.putMany(changed)
  }

  await db.outbox.updateMany({
    where: { processedAt: null, attempts: { gte: MAX_ATTEMPTS }, createdAt: { lt: startedAt } },
    data: { processedAt: new Date() },
  })

  return {
    domains: domains.length,
    links: links.length,
    written: changed.length,
    deleted: stale.length,
  }
}
