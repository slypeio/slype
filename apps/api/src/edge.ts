import { createHash, timingSafeEqual } from "node:crypto"
import { findDomainByHostname, findLinkBySlug, type PrismaClient } from "@slype/database/client"
import { toKvDomain, toKvLink } from "@slype/redirect/edge"
import { saveClicks } from "@slype/redirect/postgres"
import { Hono } from "hono"
import { z } from "zod"

interface EdgeRoutesOptions {
  db: PrismaClient
  secret: string
}

// The Worker sends one queue batch per request, at most 100 clicks. The limit leaves room for a
// larger batch size later without letting one request flood the database.
const MAX_CLICKS = 1000

const domainQuery = z.object({ hostname: z.string().min(1).max(253) })

const linkQuery = z.object({
  domainId: z.uuid(),
  // Postgres rejects a NUL byte in text, so a slug with one would fail as a server error.
  slug: z
    .string()
    .min(1)
    .max(2048)
    .refine(slug => !slug.includes("\0")),
})

/** A text field that is cut to its limit, and counts as empty when it is not text. */
function clampedText(maxLength: number) {
  return z
    .unknown()
    .transform(value =>
      typeof value === "string" && value !== "" ? value.slice(0, maxLength) : null,
    )
}

// A click needs what ties it to a domain and a time. The details are cut or emptied rather than
// refused, so one odd click costs its details and never the batch.
const clickSchema = z.object({
  id: z.uuid(),
  linkId: z.uuid().nullable(),
  domainId: z.uuid(),
  clickedAt: z.iso.datetime().transform(value => new Date(value)),
  country: z
    .unknown()
    .transform(value => (typeof value === "string" && /^[A-Z]{2}$/.test(value) ? value : null)),
  device: clampedText(64),
  browser: clampedText(64),
  referrer: clampedText(2048),
  isBot: z.unknown().transform(value => value === true),
})

const clicksBody = z.object({ clicks: z.array(z.unknown()).max(MAX_CLICKS) })

function hash(value: string) {
  return createHash("sha256").update(value).digest()
}

/**
 * The routes the cloud Worker in `apps/edge` calls: link lookups on a KV miss, and click batches
 * from its queue. Only a caller with `EDGE_API_SECRET` may use them, because they read any
 * workspace's links and write any domain's clicks.
 */
export function createEdgeRoutes({ db, secret }: EdgeRoutesOptions) {
  const app = new Hono()
  const expected = hash(`Bearer ${secret}`)

  app.use(async (context, next) => {
    const sent = hash(context.req.header("authorization") ?? "")

    // Both sides are hashed first, so the comparison takes the same time for any input.
    if (!timingSafeEqual(sent, expected)) {
      return context.body(null, 401)
    }

    await next()
  })

  // Lookups always read Postgres, because the Worker caches the answer in KV.
  app.get("/domain", async context => {
    const query = domainQuery.safeParse(context.req.query())

    if (!query.success) {
      return context.body(null, 400)
    }

    const domain = await findDomainByHostname(db, query.data.hostname)

    return context.json({ domain: domain && toKvDomain(domain) })
  })

  app.get("/link", async context => {
    const query = linkQuery.safeParse(context.req.query())

    if (!query.success) {
      return context.body(null, 400)
    }

    const link = await findLinkBySlug(db, query.data.domainId, query.data.slug)

    // The stored slug lets the Worker cache the answer under the link's own key only. A visit that
    // matched in another non-ASCII case has a key the sync never updates.
    return context.json({ link: link && toKvLink(link), slug: link?.slug ?? null })
  })

  // A 503 makes the Worker retry the whole batch. Clicks it already stored are skipped by ID. A 400
  // makes it drop the batch, so it answers only a body that is not a batch at all.
  app.post("/clicks", async context => {
    const body = clicksBody.safeParse(await context.req.json().catch(() => null))

    if (!body.success) {
      return context.body(null, 400)
    }

    const clicks = body.data.clicks.flatMap(click => {
      const parsed = clickSchema.safeParse(click)
      return parsed.success ? [parsed.data] : []
    })
    const dropped = body.data.clicks.length - clicks.length

    // The click itself stays out of the log, because nothing guarantees what an invalid one holds.
    if (dropped > 0) {
      console.warn(`Dropped ${dropped} clicks from the Worker that had no valid ID, domain or time`)
    }

    const unsaved = await saveClicks(db, clicks)

    return context.body(null, unsaved.length > 0 ? 503 : 204)
  })

  return app
}
