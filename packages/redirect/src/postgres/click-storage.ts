import type { Prisma } from "@slype/database/client"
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

interface PostgresFailure {
  meta?: { driverAdapterError?: { cause?: { originalCode?: string } } }
}

/** Says whether Postgres rejected the data itself: SQLSTATE class 22 or 23. */
function isDataError(error: unknown) {
  const code = (error as PostgresFailure).meta?.driverAdapterError?.cause?.originalCode

  return code?.startsWith("22") === true || code?.startsWith("23") === true
}

/** A click with the ID it is stored under. A click from the cloud Worker brings its own. */
export interface IdentifiedClick extends ClickEvent {
  id: string
}

/**
 * A cached link or domain can outlive its row, so the joins skip a click that points at a deleted
 * one. A plain insert would fail the foreign key and lose the whole batch. A click whose ID is
 * already stored is skipped, so a batch delivered twice is stored once.
 */
function insertClicks(db: Prisma.TransactionClient, clicks: IdentifiedClick[]) {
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
    FROM jsonb_to_recordset(${JSON.stringify(clicks)}::jsonb) AS incoming(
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
    ON CONFLICT ("id") DO NOTHING
  `
}

function isIdentified(click: ClickEvent): click is IdentifiedClick {
  return typeof (click as Partial<IdentifiedClick>).id === "string"
}

function identifyClicks(clicks: readonly ClickEvent[]) {
  return clicks.map(click => (isIdentified(click) ? click : { ...click, id: Bun.randomUUIDv7() }))
}

/** Inserts clicks one at a time, and returns the ones to try again later. */
async function insertClicksOneByOne(db: Prisma.TransactionClient, clicks: IdentifiedClick[]) {
  for (const [index, click] of clicks.entries()) {
    try {
      await insertClicks(db, [click])
    } catch (error) {
      if (!isDataError(error)) {
        console.error("Could not save clicks, will retry", error)
        return clicks.slice(index)
      }

      console.error("Dropped a click that Postgres rejected", error)
    }
  }

  return []
}

/**
 * Saves one batch, and returns the clicks to try again later. A data error means one row is at
 * fault, or a link was deleted during the insert. Inserting one by one keeps the other rows, and
 * a bad row cannot block a retry forever. Any other error says nothing about the rows.
 */
export async function saveClicks(
  db: Prisma.TransactionClient,
  batch: readonly ClickEvent[],
): Promise<IdentifiedClick[]> {
  const clicks = identifyClicks(batch)

  try {
    await insertClicks(db, clicks)
    return []
  } catch (error) {
    if (isDataError(error)) {
      return insertClicksOneByOne(db, clicks)
    }

    console.error("Could not save clicks, will retry", error)
    return clicks
  }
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
      flushTimer = setTimeout(() => {
        // A fired timer must not look armed, or a flush already running stops the next one arming.
        flushTimer = undefined
        void flush()
      }, flushIntervalMs)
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

  async function drainBuffer() {
    cancelFlush()

    while (buffer.length > 0) {
      const batch = buffer.slice(0, batchSize)
      buffer = buffer.slice(batchSize)

      const unsaved = await saveClicks(db, batch)

      if (unsaved.length > 0) {
        buffer = [...unsaved, ...buffer]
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
      scheduleFlush()

      if (buffer.length >= batchSize) {
        void flush()
      }
    },

    flush,

    async close() {
      await flush()
      cancelFlush()

      if (buffer.length > 0) {
        console.error(`Lost ${buffer.length} clicks that could not be saved before closing`)
      }
    },
  }
}
