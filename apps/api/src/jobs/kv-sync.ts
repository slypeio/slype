import { findDomainByHostname, type OutboxModel, type Prisma } from "@slype/database/client"
import {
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
// Processed rows stay a week, so a sync problem can still be traced.
const RETENTION_MS = 7 * 24 * 60 * 60_000
// A domain row is written outside the domain's transaction, so it can be lost. The full rewrite
// repairs anything a lost or failed row left behind.
const RECONCILE_INTERVAL_MS = 60 * 60_000
const MAX_ERROR_LENGTH = 1000

interface KvSyncOptions {
  db: Prisma.TransactionClient
  kv: KvStore
}

/** A KV write: a value to put, or null to delete the key. */
type KvChanges = Map<string, string | null>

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
      for (const key of await kv.listKeys(getLinkKeyPrefix(hostname))) {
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
        entries.push({ key, value })
      }
    }

    if (deletions.length > 0) {
      await kv.deleteMany(deletions)
    }

    if (entries.length > 0) {
      await kv.putMany(entries)
    }
  }

  /** Syncs one batch, and returns how many rows it took. A failed batch stays for the next run. */
  async function syncOutbox() {
    const rows = await db.outbox.findMany({
      where: { processedAt: null },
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

    await db.outbox.deleteMany({
      where: { processedAt: { lt: new Date(Date.now() - RETENTION_MS) } },
    })

    return rows.length
  }

  return { syncOutbox, reconcile: () => reconcileKv({ db, kv }) }
}

/**
 * Runs the sync on a timer, and rewrites all of KV at boot and every hour. A full batch runs the
 * next one at once, and a failure doubles the wait up to five minutes, so an outage at Cloudflare
 * does not flood the log.
 */
export function startKvSync({ syncOutbox, reconcile }: ReturnType<typeof createKvSync>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let reconciledAt = 0

  async function tick() {
    let delay = INTERVAL_MS

    try {
      if (Date.now() - reconciledAt >= RECONCILE_INTERVAL_MS) {
        await reconcile()
        reconciledAt = Date.now()
      }

      const count = await syncOutbox()

      failures = 0
      delay = count === BATCH_SIZE ? 0 : INTERVAL_MS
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
        .create({ data: { action: "upsert", hostname: hostname.toLowerCase(), slug: null } })
        .catch((error: unknown) => {
          console.error(`Could not queue ${hostname} for KV`, error)
        })
    },
  }
}

/**
 * Makes KV match Postgres: it writes every domain and link, and deletes every other key. It runs at
 * boot, every hour, and from `bun run kv:backfill` for the first deploy. It leaves `Outbox` alone:
 * a pending row is never newer than what this reads, so applying it afterwards changes nothing that
 * a later row would not change again.
 */
export async function reconcileKv({ db, kv }: KvSyncOptions) {
  const domains = await db.domain.findMany()
  const hostnames = new Map(domains.map(domain => [domain.id, domain.hostname]))
  const links = await db.link.findMany()
  const entries: KvEntry[] = domains.map(domain => ({
    key: getDomainKey(domain.hostname),
    value: JSON.stringify(toKvDomain(domain)),
  }))

  for (const link of links) {
    const hostname = hostnames.get(link.domainId) ?? ""

    entries.push({
      key: await getLinkKey(hostname, link.slug),
      value: JSON.stringify(toKvLink(link)),
    })
  }

  const keep = new Set(entries.map(({ key }) => key))
  const stale = (await kv.listKeys("")).filter(key => !keep.has(key))

  if (stale.length > 0) {
    await kv.deleteMany(stale)
  }

  if (entries.length > 0) {
    await kv.putMany(entries)
  }

  return { domains: domains.length, links: links.length, deleted: stale.length }
}
