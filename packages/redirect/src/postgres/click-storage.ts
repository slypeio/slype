import type { Prisma } from "@wend/database/client"
import type { ClickEvent, ClickStorage } from "../types"

interface PostgresClickStorageOptions {
  batchSize?: number
  flushIntervalMs?: number
  maxBufferedClicks?: number
}

export interface PostgresClickStorage extends ClickStorage {
  record(click: ClickEvent): void
  /** Saves everything in the buffer. It never rejects, and keeps the clicks it could not save. */
  flush(): Promise<void>
  /** Saves what it can, then stops the flush timer. Call it before the process exits. */
  close(): Promise<void>
}

/**
 * Buffers clicks in memory and inserts them in batches. `record` only touches the buffer, so a slow
 * database cannot reach a request. The buffer is bounded, and it drops its oldest clicks when an
 * outage outlasts it.
 */
export function createPostgresClickStorage(
  db: Prisma.TransactionClient,
  {
    batchSize = 500,
    flushIntervalMs = 1000,
    maxBufferedClicks = 10_000,
  }: PostgresClickStorageOptions = {},
): PostgresClickStorage {
  let buffer: ClickEvent[] = []
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let activeFlush: Promise<void> | undefined

  function scheduleFlush() {
    if (flushTimer === undefined) {
      flushTimer = setTimeout(() => void flush(), flushIntervalMs)
      flushTimer.unref()
    }
  }

  function cancelFlush() {
    clearTimeout(flushTimer)
    flushTimer = undefined
  }

  function trimBuffer() {
    const overflow = buffer.length - maxBufferedClicks

    if (overflow > 0) {
      buffer = buffer.slice(overflow)
      console.warn(`Dropped ${overflow} clicks because the buffer is full`)
    }
  }

  /**
   * A cached link or domain can outlive its row, so the joins skip a click that points at a deleted
   * one. A plain insert would fail the foreign key and lose the whole batch.
   */
  function insertClicks(clicks: ClickEvent[]) {
    const rows = clicks.map(click => ({ ...click, id: Bun.randomUUIDv7() }))

    return db.$executeRaw`
      INSERT INTO "Click"
        ("id", "linkId", "domainId", "clickedAt", "country", "device", "browser", "referrer", "isBot")
      SELECT
        incoming."id",
        incoming."linkId",
        incoming."domainId",
        incoming."clickedAt",
        incoming."country",
        incoming."device",
        incoming."browser",
        incoming."referrer",
        incoming."isBot"
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS incoming(
        "id" text,
        "linkId" text,
        "domainId" text,
        "clickedAt" timestamp,
        "country" text,
        "device" text,
        "browser" text,
        "referrer" text,
        "isBot" boolean
      )
      JOIN "Domain" ON "Domain"."id" = incoming."domainId"
      LEFT JOIN "Link" ON "Link"."id" = incoming."linkId"
      WHERE incoming."linkId" IS NULL OR "Link"."id" IS NOT NULL
    `
  }

  async function isDatabaseUp() {
    try {
      await db.$queryRaw`SELECT 1`
      return true
    } catch {
      return false
    }
  }

  async function insertClicksOneByOne(clicks: ClickEvent[]) {
    for (const click of clicks) {
      try {
        await insertClicks([click])
      } catch (error) {
        console.error("Dropped a click that Postgres rejected", error)
      }
    }
  }

  /**
   * Saves one batch, and returns false when it should run again later. A failure on a healthy
   * database means one row is at fault, or a link was deleted during the insert. Inserting one by
   * one keeps the other rows, and a bad row cannot block the buffer forever.
   */
  async function saveBatch(batch: ClickEvent[]) {
    try {
      await insertClicks(batch)
      return true
    } catch (error) {
      if (await isDatabaseUp()) {
        await insertClicksOneByOne(batch)
        return true
      }

      console.error("Could not save clicks, will retry", error)
      return false
    }
  }

  async function drainBuffer() {
    cancelFlush()

    while (buffer.length > 0) {
      const batch = buffer.slice(0, batchSize)
      buffer = buffer.slice(batchSize)

      if (!(await saveBatch(batch))) {
        buffer = [...batch, ...buffer]
        trimBuffer()
        scheduleFlush()
        return
      }
    }
  }

  function flush() {
    activeFlush ??= drainBuffer().finally(() => {
      activeFlush = undefined
    })

    return activeFlush
  }

  return {
    record(click) {
      buffer.push(click)
      trimBuffer()

      if (buffer.length >= batchSize) {
        void flush()
      } else {
        scheduleFlush()
      }
    },

    flush,

    async close() {
      await flush()
      cancelFlush()
    },
  }
}
