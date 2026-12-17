import { randomInt } from "node:crypto"
import { ORPCError } from "@orpc/server"
import {
  createTextSchema,
  destinationSchema,
  LINK_LIST_MAX_PAGE,
  LINK_NOTES_MAX_LENGTH,
  LINK_SORTS,
  type LinkSort,
  slugSchema,
} from "@slype/core/links"
import { type LinkModel, LinkStatus, Prisma } from "@slype/database/client"
import { foldCase, toKvLink } from "@slype/redirect/edge"
import { DAY_MS, dayIn, shiftDayKey, uniq } from "@underpin/utils"
import { z } from "zod"
import { getZoneDay, getZoneDayStart } from "../../lib/zone-days"
import { createOnce } from "../create-once"
import {
  type Access,
  accessProcedure,
  getCallerIdentity,
  isForeignKeyConflict,
  isUniqueConflict,
  requireAccess,
  requireDomainAccess,
  workspaceInput,
} from "../procedures"
import { linkResponse, linkPage } from "../responses"

const MAX_PAGE_SIZE = 100
const DEFAULT_PAGE_SIZE = 25
const DAILY_CLICK_DAYS = 30
const GENERATED_SLUG_LENGTH = 7
const GENERATED_SLUG_ATTEMPTS = 5

// Lowercase only, because slugs compare without case.
const GENERATED_SLUG_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"

const linkInclude = {
  domain: { select: { hostname: true, shared: true } },
  tags: { select: { tag: { select: { id: true, name: true, color: true } } } },
} as const

type LinkWithRelations = Prisma.LinkGetPayload<{ include: typeof linkInclude }>

interface OutboxLink extends Pick<
  LinkModel,
  "id" | "domainId" | "destination" | "status" | "slug"
> {
  domain: { hostname: string }
}

// Paths that other services read from a domain. On a shared domain, a workspace that claimed one
// would speak for every workspace there.
const SHARED_DOMAIN_RESERVED_SLUGS = new Set([
  "ads.txt",
  "app-ads.txt",
  "apple-app-site-association",
  "crossdomain.xml",
  "favicon.ico",
  "humans.txt",
  "robots.txt",
  "security.txt",
  "sitemap.xml",
])

export const notesSchema = createTextSchema(LINK_NOTES_MAX_LENGTH).nullable()

const tagIdsSchema = z
  .array(z.uuid())
  .max(50)
  .transform(tagIds => uniq(tagIds))

const linkInput = workspaceInput.extend({ linkId: z.uuid().describe("Link ID from listLinks.") })

/** `contains` becomes a LIKE pattern, so these characters would otherwise act as wildcards. */
function escapeLikePattern(text: string) {
  return text.replace(/[\\%_]/g, "\\$&")
}

function generateSlug() {
  return Array.from(
    { length: GENERATED_SLUG_LENGTH },
    () => GENERATED_SLUG_ALPHABET[randomInt(GENERATED_SLUG_ALPHABET.length)],
  ).join("")
}

function createSlugConflictError() {
  return new ORPCError("CONFLICT", { message: "That slug is taken on this domain." })
}

/** For a domain or tag deleted after its check passed, which only the database can catch. */
function createStaleReferenceError() {
  return new ORPCError("FORBIDDEN", {
    message: "That domain or tag is no longer in this workspace.",
  })
}

/** Slugs on a shared domain are never reused, so a link there can only be archived. */
function createSharedSlugError() {
  return new ORPCError("FORBIDDEN", {
    message: "A slug on a shared domain is permanent. Archive the link instead.",
  })
}

function serializeLink({ domain, tags, ...link }: LinkWithRelations) {
  return {
    ...link,
    hostname: domain.hostname,
    isSharedDomain: domain.shared,
    tags: tags.map(({ tag }) => tag),
  }
}

/**
 * A page of link IDs ranked by clicks: imported ones plus human ones, as each row counts them. The
 * ranking needs every matching link's count, so the IDs come first and Postgres ranks them in one
 * query. Ties fall back to the newest link.
 */
async function getLinkIdsByClicks(
  db: Prisma.TransactionClient,
  where: Prisma.LinkWhereInput,
  order: Prisma.SortOrder,
  skip: number,
  take: number,
) {
  const matches = await db.link.findMany({ where, select: { id: true } })

  if (matches.length === 0) {
    return []
  }

  const direction = order === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT link."id"
    FROM "Link" link
    LEFT JOIN LATERAL (
      SELECT count(*) AS "clicks"
      FROM "Click" click
      WHERE click."linkId" = link."id" AND click."isBot" = false
    ) counted ON true
    WHERE link."id" = ANY(${matches.map(match => match.id)})
    ORDER BY link."importedClicks" + counted."clicks" ${direction}, link."id" DESC
    LIMIT ${take} OFFSET ${skip}
  `

  return rows.map(row => row.id)
}

/** The order of a sort the database applies itself. The ID breaks ties, so pages never overlap. */
function getLinkOrderBy(
  sort: Exclude<LinkSort, "clicks">,
  order: Prisma.SortOrder,
): Prisma.LinkOrderByWithRelationInput[] {
  if (sort === "link") {
    return [{ domain: { hostname: order } }, { slug: order }, { id: order }]
  }

  return [{ createdAt: order }, { id: order }]
}

/**
 * Counts each link's lifetime clicks in one query: its imported total plus its recorded clicks.
 * Bots are recorded but never counted.
 */
async function countLinkClicks(db: Prisma.TransactionClient, links: LinkWithRelations[]) {
  const rows = await db.click.groupBy({
    by: ["linkId"],
    where: { linkId: { in: links.map(link => link.id) }, isBot: false },
    _count: { _all: true },
  })
  const recordedClicks = new Map(rows.map(row => [row.linkId, row._count._all]))

  return links.map(link => link.importedClicks + (recordedClicks.get(link.id) ?? 0))
}

/**
 * Counts the days the chart covers, up to 30: from the day of the workspace's first human click on
 * a link, because imported clicks have no dates and would draw as a fall to zero. A line needs two
 * points, so the chart keeps at least 2 days. Days are in the workspace's zone.
 */
async function countChartDays(
  db: Prisma.TransactionClient,
  { workspace, domainLimit }: Access,
  today: string,
) {
  const timeZone = workspace.timezone
  const windowStart = shiftDayKey(today, 1 - DAILY_CLICK_DAYS)

  // The `linkId` subquery keeps the query on the `Click` index.
  const [row] = await db.$queryRaw<{ firstDay: string | null }[]>`
    SELECT to_char(${getZoneDay(Prisma.sql`min(click."clickedAt")`, timeZone)}, 'YYYY-MM-DD') AS "firstDay"
    FROM "Click" click
    WHERE click."linkId" IN (
        SELECT link."id" FROM "Link" link
        WHERE link."workspaceId" = ${workspace.id}
          AND (${domainLimit}::text IS NULL OR link."domainId" = ${domainLimit})
      )
      AND click."isBot" = false
      AND click."clickedAt" >= ${getZoneDayStart(windowStart, timeZone)}
      AND click."clickedAt" < ${getZoneDayStart(shiftDayKey(today, 1), timeZone)}
  `

  if (!row?.firstDay) {
    return DAILY_CLICK_DAYS
  }

  const skipped = (Date.parse(row.firstDay) - Date.parse(windowStart)) / DAY_MS

  return DAILY_CLICK_DAYS - Math.min(skipped, DAILY_CLICK_DAYS - 2)
}

/**
 * Counts each link's human clicks per day in the workspace's zone, from the workspace's first
 * recorded click or 30 days ago, whichever is later, to today. A page holds at most 100 links, so
 * the answer holds at most 3,000 rows. Starting from `linkId` keeps it on the `Click` index, and
 * the join repeats what the caller may reach.
 */
async function countDailyClicks(db: Prisma.TransactionClient, access: Access, linkIds: string[]) {
  const { workspace, domainLimit } = access
  const timeZone = workspace.timezone
  const today = dayIn(Date.now(), timeZone)
  const days = await countChartDays(db, access, today)
  const firstDay = shiftDayKey(today, 1 - days)
  const rows = await db.$queryRaw<{ linkId: string; day: number; clicks: bigint }[]>`
    SELECT click."linkId", (${getZoneDay(Prisma.sql`click."clickedAt"`, timeZone)} - ${firstDay}::date) AS day, count(*) AS clicks
    FROM "Click" click
    JOIN "Link" link ON link."id" = click."linkId"
    WHERE click."linkId" = ANY(${linkIds})
      AND click."isBot" = false
      AND click."clickedAt" >= ${getZoneDayStart(firstDay, timeZone)}
      AND link."workspaceId" = ${workspace.id}
      AND (${domainLimit}::text IS NULL OR link."domainId" = ${domainLimit})
    GROUP BY 1, 2
  `
  const dailyClicks = new Map(linkIds.map(id => [id, Array<number>(days).fill(0)]))

  for (const { linkId, day, clicks } of rows) {
    const counts = dailyClicks.get(linkId)

    // A click dated after today has no place on the chart.
    if (counts && day < days) {
      counts[day] = Number(clicks)
    }
  }

  return dailyClicks
}

/** Loads a link in the workspace. Another workspace's link looks the same as a missing one. */
async function getLink(db: Prisma.TransactionClient, access: Access, linkId: string) {
  const link = await db.link.findFirst({
    where: { id: linkId, workspaceId: access.workspace.id },
    include: linkInclude,
  })

  if (!link) {
    throw new ORPCError("NOT_FOUND", { message: "That link does not exist." })
  }

  requireDomainAccess(access, link.domainId)

  return link
}

/**
 * Locks and loads a link for a write, so call it first in a transaction. Without the lock, an
 * overlapping write could change the row after this read. A blocked link stays as it is, so its
 * owner cannot undo the block.
 */
async function getWritableLink(db: Prisma.TransactionClient, access: Access, linkId: string) {
  await db.$queryRaw`
    SELECT id FROM "Link" WHERE id = ${linkId} AND "workspaceId" = ${access.workspace.id} FOR UPDATE
  `

  const link = await getLink(db, access, linkId)

  if (link.status === "blocked") {
    throw new ORPCError("FORBIDDEN", { message: "This link is blocked and cannot change." })
  }

  return link
}

/** Checks that a domain can hold this workspace's links: its own, or a shared one. */
async function requireLinkDomain(db: Prisma.TransactionClient, access: Access, domainId: string) {
  requireDomainAccess(access, domainId)

  const domain = await db.domain.findFirst({
    where: { id: domainId, OR: [{ workspaceId: access.workspace.id }, { shared: true }] },
  })

  if (!domain) {
    throw new ORPCError("FORBIDDEN", { message: "That domain is not in this workspace." })
  }

  return domain
}

async function requireWorkspaceTags(
  db: Prisma.TransactionClient,
  { workspace }: Access,
  tagIds: string[],
) {
  const count = await db.tag.count({ where: { id: { in: tagIds }, workspaceId: workspace.id } })

  if (count !== tagIds.length) {
    throw new ORPCError("FORBIDDEN", { message: "Those tags are not all in this workspace." })
  }
}

/** The row that queues a link for KV. Keys are lowercase, as hostnames and slugs ignore case. */
export function getUpsertOutboxData(link: OutboxLink) {
  return {
    action: "upsert",
    hostname: foldCase(link.domain.hostname),
    slug: foldCase(link.slug),
    // A spread object fits Prisma's JSON input type, which an interface does not.
    payload: { ...toKvLink(link) },
  } satisfies Prisma.OutboxCreateManyInput
}

export function getDeleteOutboxData(hostname: string, slug: string) {
  return {
    action: "delete",
    hostname: foldCase(hostname),
    slug: foldCase(slug),
  } satisfies Prisma.OutboxCreateManyInput
}

function queueUpsert(db: Prisma.TransactionClient, link: LinkWithRelations) {
  return db.outbox.create({ data: getUpsertOutboxData(link) })
}

function queueDelete(db: Prisma.TransactionClient, hostname: string, slug: string) {
  return db.outbox.create({ data: getDeleteOutboxData(hostname, slug) })
}

const list = accessProcedure
  .route({
    operationId: "listLinks",
    summary: "List links in a workspace.",
    description: "Requires links:read.",
    method: "GET",
    path: "/workspaces/{workspaceId}/links",
  })
  .input(
    workspaceInput.extend({
      domainId: z.uuid().optional().describe("Domain ID from listDomains."),
      tagId: z.uuid().optional().describe("Tag ID from listTags."),
      status: z.enum(LinkStatus).optional().describe("Link status."),
      search: createTextSchema(200).optional().describe("Search by slug or destination."),
      page: z.coerce
        .number()
        .int()
        .min(1)
        .max(LINK_LIST_MAX_PAGE)
        .optional()
        .describe("Page number, starting at 1."),
      perPage: z.coerce
        .number()
        .int()
        .min(1)
        .max(MAX_PAGE_SIZE)
        .optional()
        .describe("Links per page. Defaults to 25, at most 100."),
      sort: z.enum(LINK_SORTS).default("createdAt").describe("Field to sort by."),
      order: z.enum(["asc", "desc"]).default("desc").describe("Sort direction."),
    }),
  )
  .use(requireAccess({ role: "member", scope: "links:read" }))
  .output(linkPage)
  .handler(async ({ context, input }) => {
    const { domainId, search, status, tagId, sort, order } = input

    if (domainId) {
      requireDomainAccess(context, domainId)
    }

    // `citext` columns stay case-sensitive under `contains`, so every field sets the mode.
    const contains = {
      contains: search && escapeLikePattern(search),
      mode: "insensitive",
    } as const

    const where = {
      workspaceId: context.workspace.id,
      domainId: context.domainLimit ?? domainId,
      status,
      tags: tagId ? { some: { tagId } } : undefined,
      OR: search ? [{ slug: contains }, { destination: contains }] : undefined,
    } satisfies Prisma.LinkWhereInput

    async function withClicks(links: LinkWithRelations[]) {
      const [clicks, dailyClicks] = await Promise.all([
        countLinkClicks(context.db, links),
        countDailyClicks(
          context.db,
          context,
          links.map(link => link.id),
        ),
      ])

      return links.map((link, index) => ({
        ...serializeLink(link),
        clicks: clicks[index] ?? 0,
        dailyClicks: dailyClicks.get(link.id) ?? [],
      }))
    }

    async function getPage(skip: number, take: number) {
      if (sort !== "clicks") {
        return context.db.link.findMany({
          where,
          include: linkInclude,
          orderBy: getLinkOrderBy(sort, order),
          skip,
          take,
        })
      }

      const ids = await getLinkIdsByClicks(context.db, where, order, skip, take)
      const links = await context.db.link.findMany({
        where: { id: { in: ids } },
        include: linkInclude,
      })
      const linksById = new Map(links.map(link => [link.id, link]))

      // A link deleted between the two reads drops out of the page.
      return ids.flatMap(id => linksById.get(id) ?? [])
    }

    // A page past the end comes back empty, with the count that tells the caller where the last
    // page is.
    const page = input.page ?? 1
    const perPage = input.perPage ?? DEFAULT_PAGE_SIZE
    const [total, links] = await Promise.all([
      context.db.link.count({ where }),
      getPage((page - 1) * perPage, perPage),
    ])

    return {
      items: await withClicks(links),
      total,
      page,
      perPage,
      pageCount: Math.max(1, Math.ceil(total / perPage)),
    }
  })

const get = accessProcedure
  .route({
    operationId: "getLink",
    summary: "Get a link.",
    description: "Requires links:read.",
    method: "GET",
    path: "/workspaces/{workspaceId}/links/{linkId}",
  })
  .input(linkInput)
  .use(requireAccess({ role: "member", scope: "links:read" }))
  .output(linkResponse)
  .handler(async ({ context, input }) => {
    return serializeLink(await getLink(context.db, context, input.linkId))
  })

const linkFields = {
  slug: slugSchema.optional().describe("Link path. Leave out on creation to generate one."),
  notes: notesSchema.optional().describe("Private notes. Send null to clear them."),
  tagIds: tagIdsSchema.optional().describe("Tag IDs to assign. An empty list clears the tags."),
}

const create = accessProcedure
  .route({
    operationId: "createLink",
    summary: "Create a link.",
    description: "Requires links:write.",
    method: "POST",
    path: "/workspaces/{workspaceId}/links",
    successStatus: 201,
  })
  .input(
    workspaceInput.extend({
      domainId: z.uuid().describe("Domain ID from listDomains."),
      ...linkFields,
      destination: destinationSchema.describe("Destination URL."),
    }),
  )
  .use(requireAccess({ role: "member", scope: "links:write" }))
  .output(linkResponse)
  .handler(async ({ context, input }) => {
    const { domainId, slug, destination, notes, tagIds = [] } = input

    const domain = await requireLinkDomain(context.db, context, domainId)

    if (domain.shared && slug && SHARED_DOMAIN_RESERVED_SLUGS.has(slug.toLowerCase())) {
      throw new ORPCError("BAD_REQUEST", { message: "That slug is reserved on this domain." })
    }

    function save(linkSlug: string) {
      return createOnce(
        context,
        "links",
        { domainId, destination, slug, notes: notes ?? null, tagIds },
        linkResponse,
        async transaction => {
          await requireWorkspaceTags(transaction, context, tagIds)

          const link = await transaction.link.create({
            data: {
              workspaceId: context.workspace.id,
              domainId,
              slug: linkSlug,
              destination,
              notes,
              tags: { create: tagIds.map(tagId => ({ tagId })) },
            },
            include: linkInclude,
          })

          await queueUpsert(transaction, link)

          return serializeLink(link)
        },
      )
    }

    const attempts = slug ? 1 : GENERATED_SLUG_ATTEMPTS

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const link = await save(slug ?? generateSlug())

        if (context.retry?.replayed) {
          return link
        }

        // A recent visit may have cached this slug as missing.
        context.linkLookup.invalidateLink(link.domainId, link.slug)

        const { userId, source } = getCallerIdentity(context.caller)
        context.analytics.track({
          event: "link_created",
          userId,
          properties: { workspaceId: context.workspace.id, source, count: 1 },
        })

        return link
      } catch (error) {
        if (isForeignKeyConflict(error)) {
          throw createStaleReferenceError()
        }

        if (!isUniqueConflict(error)) {
          throw error
        }
      }
    }

    throw createSlugConflictError()
  })

const update = accessProcedure
  .route({
    operationId: "updateLink",
    summary: "Update a link.",
    description: "Requires links:write.",
    method: "PATCH",
    path: "/workspaces/{workspaceId}/links/{linkId}",
  })
  .input(
    linkInput.extend({
      ...linkFields,
      destination: destinationSchema.optional().describe("Destination URL."),
      status: z.enum(["active", "archived"]).optional().describe("Link status."),
    }),
  )
  .use(requireAccess({ role: "member", scope: "links:write" }))
  .output(linkResponse)
  .handler(async ({ context, input }) => {
    const { linkId, slug, destination, notes, status, tagIds } = input

    try {
      const { link, previousSlug } = await context.db.$transaction(async transaction => {
        const current = await getWritableLink(transaction, context, linkId)

        if (current.domain.shared && slug && slug.toLowerCase() !== current.slug.toLowerCase()) {
          throw createSharedSlugError()
        }

        if (tagIds) {
          await requireWorkspaceTags(transaction, context, tagIds)
        }

        const link = await transaction.link.update({
          where: { id: current.id },
          data: {
            slug,
            destination,
            notes,
            status,
            tags: tagIds && {
              deleteMany: {},
              create: tagIds.map(tagId => ({ tagId })),
            },
          },
          include: linkInclude,
        })

        // KV keys fold only ASCII, so a change in a non-ASCII letter's case moves the key too.
        if (foldCase(current.slug) !== foldCase(link.slug)) {
          await queueDelete(transaction, current.domain.hostname, current.slug)
        }

        await queueUpsert(transaction, link)

        return { link, previousSlug: current.slug }
      })

      context.linkLookup.invalidateLink(link.domainId, previousSlug)
      context.linkLookup.invalidateLink(link.domainId, link.slug)

      return serializeLink(link)
    } catch (error) {
      if (isForeignKeyConflict(error)) {
        throw createStaleReferenceError()
      }

      if (isUniqueConflict(error)) {
        throw createSlugConflictError()
      }

      throw error
    }
  })

const remove = accessProcedure
  .route({
    operationId: "deleteLink",
    summary: "Delete a link.",
    description: "Requires links:write.",
    method: "DELETE",
    path: "/workspaces/{workspaceId}/links/{linkId}",
    successStatus: 204,
  })
  .input(linkInput)
  .use(requireAccess({ deletion: true, role: "member", scope: "links:write" }))
  .output(z.void())
  .handler(async ({ context, input }) => {
    const link = await context.db.$transaction(async transaction => {
      const current = await getWritableLink(transaction, context, input.linkId)

      if (current.domain.shared) {
        throw createSharedSlugError()
      }

      await transaction.link.delete({ where: { id: current.id } })
      await queueDelete(transaction, current.domain.hostname, current.slug)

      return current
    })

    context.linkLookup.invalidateLink(link.domainId, link.slug)
  })

export const linksRouter = { list, get, create, update, delete: remove }
