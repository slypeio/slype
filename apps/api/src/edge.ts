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

// The Worker sends at most one queue batch per request, and a batch holds at most 100 clicks.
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

const clickSchema = z.object({
  id: z.uuid(),
  linkId: z.uuid().nullable(),
  domainId: z.uuid(),
  clickedAt: z.iso.datetime().transform(value => new Date(value)),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  device: z.string().max(64).nullable(),
  browser: z.string().max(64).nullable(),
  referrer: z.string().max(2048).nullable(),
  isBot: z.boolean(),
})

const clicksBody = z.object({ clicks: z.array(clickSchema).max(MAX_CLICKS) })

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

    return context.json({ link: link && toKvLink(link) })
  })

  // A 503 makes the Worker retry the whole batch. Clicks it already stored are skipped by ID.
  app.post("/clicks", async context => {
    const body = clicksBody.safeParse(await context.req.json().catch(() => null))

    if (!body.success) {
      return context.body(null, 400)
    }

    const unsaved = await saveClicks(db, body.data.clicks)

    return context.body(null, unsaved.length > 0 ? 503 : 204)
  })

  return app
}
