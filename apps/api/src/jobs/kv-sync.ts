import { createHash } from "node:crypto"
import { findDomainByHostname, type OutboxModel, type Prisma } from "@slype/database/client"
import {
  foldCase,
  getDomainKey,
  getLinkKey,
  getLinkKeyPrefix,
  type KvLink,
  toKvDomain,
  toKvLink,
} from "@slype/redirect/edge"
import type { PostgresLinkLookup } from "@slype/redirect/postgres"
import type { KvEntry, KvStore } from "../services/cloudflare/kv"

const BATCH_SIZE = 1000
const INTERVAL_MS = 2000
const MAX_BACKOFF_MS = 5 * 60_000
// A row that failed this often waits for the next reconcile, so later rows keep flowing.
const MAX_ATTEMPTS = 5
// Rows stay a week, so a sync problem can still be traced.
const RETENTION_MS = 7 * 24 * 60 * 60_000
const PURGE_INTERVAL_MS = 60 * 60_000
// A domain row is written outside the domain's transaction, so it can be lost. The reconcile
// repairs anything a lost, failed or parked row left behind.
const RECONCILE_INTERVAL_MS = 60 * 60_000
const RECONCILE_RETRY_MS = 5 * 60_000
const MAX_ERROR_LENGTH = 1000

interface KvSyncOptions {
  db: Prisma.TransactionClient
  kv: KvStore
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
 * Applies the changes in `Outbox` to the Worker's KV namespace, oldest first. A link row carries the
 * value to write. A domain row (no slug) carries nothing, and the current row is read instead,
 * because the routes that change a domain write it outside a transaction.
 */
export function createKvSync({ db, kv }: KvSyncOptions) {
  async function collectChanges(rows: OutboxModel[]) {
    const changes: KvChanges = new Map()
    const removedHostnames = new Set<string>()

    for (const row of rows) {
      if (row.slug === null) {
        const domain = await findDomainByHostname(db, row.hostname)
        const key = getDomainKey(row.hostname)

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

    return changes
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

    if (deletions.length > 0) {
      await kv.deleteMany(deletions)
    }

    if (entries.length > 0) {
      await kv.putMany(entries)
    }
  }

  /**
   * Syncs one batch, and returns how many rows it took. A failed batch stays for the next run, and
   * a row that failed `MAX_ATTEMPTS` times is parked until the next reconcile.
   */
  async function syncOutbox() {
    const rows = await db.outbox.findMany({
      where: { processedAt: null, attempts: { lt: MAX_ATTEMPTS } },
      orderBy: { id: "asc" },
      take: BATCH_SIZE,
    })
    const ids = rows.map(row => row.id)

    if (rows.length > 0) {
      try {
        await applyChanges(await collectChanges(rows))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)

        await db.outbox.updateMany({
          where: { id: { in: ids } },
          data: { attempts: { increment: 1 }, lastError: message.slice(0, MAX_ERROR_LENGTH) },
        })

        throw error
      }

      await db.outbox.updateMany({ where: { id: { in: ids } }, data: { processedAt: new Date() } })
    }

    return rows.length
  }

  /** Says whether any row is parked, so the loop can reconcile without waiting for the hour. */
  async function hasParkedRows() {
    const count = await db.outbox.count({
      where: { processedAt: null, attempts: { gte: MAX_ATTEMPTS } },
    })

    return count > 0
  }

  return { syncOutbox, hasParkedRows, reconcile: () => reconcileKv({ db, kv }) }
}

interface ReconcileSchedulerOptions {
  reconcile: () => Promise<unknown>
  hasParkedRows: () => Promise<boolean>
  now?: () => number
}

/**
 * Decides when the reconcile runs: at the first call, an hour after each success, and early when a
 * row is parked. After a failure it waits 5 minutes even with parked rows, because during a KV
 * outage every row parks, and a full reconcile every 2 seconds would only fail again.
 */
export function createReconcileScheduler({
  reconcile,
  hasParkedRows,
  now = Date.now,
}: ReconcileSchedulerOptions) {
  let dueAt = 0
  let retryAt = 0

  return async function reconcileWhenDue() {
    if (now() < retryAt || (now() < dueAt && !(await hasParkedRows()))) {
      return
    }

    try {
      await reconcile()
      dueAt = now() + RECONCILE_INTERVAL_MS
      retryAt = 0
    } catch (error) {
      retryAt = now() + RECONCILE_RETRY_MS
      dueAt = retryAt
      console.error("Could not reconcile KV, will retry in 5 minutes", error)
    }
  }
}

/**
 * Runs the sync on a timer. A full batch runs the next one at once, and a failure doubles the wait
 * up to five minutes, so an outage at Cloudflare does not flood the log. The reconcile runs on its own
 * schedule, and its failures never hold up the sync.
 */
export function startKvSync({
  syncOutbox,
  hasParkedRows,
  reconcile,
}: ReturnType<typeof createKvSync>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  const reconcileWhenDue = createReconcileScheduler({ reconcile, hasParkedRows })

  async function tick() {
    let delay = INTERVAL_MS

    try {
      const count = await syncOutbox()

      failures = 0
      delay = count === BATCH_SIZE ? 0 : INTERVAL_MS
      await reconcileWhenDue()
    } catch (error) {
      failures += 1
      delay = Math.min(INTERVAL_MS * 2 ** failures, MAX_BACKOFF_MS)
      console.error(`Could not sync links to KV, will retry in ${delay / 1000} s`, error)
    }

    timer = setTimeout(() => void tick(), delay)
  }

  timer = setTimeout(() => void tick(), 0)

  return {
    stop() {
      clearTimeout(timer)
    },
  }
}

/**
 * Deletes old `Outbox` rows, on every install. With the KV sync on, a processed row goes after a
 * week. With it off, nothing processes rows, so every row goes after a week: a later switch to the
 * cloud setup starts with a reconcile, which reads Postgres and needs none of them.
 */
export async function purgeOutbox(
  db: Prisma.TransactionClient,
  { isSyncOn }: { isSyncOn: boolean },
) {
  const cutoff = new Date(Date.now() - RETENTION_MS)

  await db.outbox.deleteMany({
    where: isSyncOn ? { processedAt: { lt: cutoff } } : { createdAt: { lt: cutoff } },
  })
}

/** Runs `purgeOutbox` at boot and every hour. */
export function startOutboxPurge(db: Prisma.TransactionClient, options: { isSyncOn: boolean }) {
  async function purge() {
    try {
      await purgeOutbox(db, options)
    } catch (error) {
      console.error("Could not delete old Outbox rows", error)
    }
  }

  void purge()

  return setInterval(() => void purge(), PURGE_INTERVAL_MS)
}

/**
 * Adds a domain row to `Outbox` whenever the redirect cache drops a domain. Every domain change
 * already does that, so no route needs to know about KV. The row is written after the change, so a
 * failed write leaves KV behind until the hourly rewrite.
 */
export function withKvDomainSync(
  linkLookup: PostgresLinkLookup,
  db: Prisma.TransactionClient,
): PostgresLinkLookup {
  return {
    ...linkLookup,
    invalidateDomain(hostname) {
      linkLookup.invalidateDomain(hostname)

      // The action is unused on a domain row, which the sync resolves from the current row.
      void db.outbox
        .create({ data: { action: "upsert", hostname: foldCase(hostname), slug: null } })
        .catch((error: unknown) => {
          console.error(`Could not queue ${hostname} for KV`, error)
        })
    },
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
