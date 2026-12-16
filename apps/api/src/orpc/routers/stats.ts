import { ORPCError } from "@orpc/server"
import { Prisma, type PrismaClient } from "@slype/database/client"
import { DAY_MS, dayIn, shiftDayKey, sumBy } from "@underpin/utils"
import { z } from "zod"
import { getZoneDay, getZoneDayStart } from "../../lib/zone-days"
import { accessProcedure, requireAccess, requireDomainAccess, workspaceInput } from "../procedures"
import { linkStats, domainStats, workspaceStats } from "../responses"

type ClickScope =
  | { type: "link"; linkId: string }
  | { type: "domain"; domainId: string }
  | { type: "sharedDomain"; domainId: string; workspaceId: string }
  | { type: "workspace"; workspaceId: string }

/** Calendar days in the workspace's zone, both inclusive. */
interface DayRange {
  from: string
  to: string
  timeZone: string
}

interface BreakdownRow {
  value: string | null
  clicks: bigint
}

const DEFAULT_RANGE_DAYS = 30
const MAX_RANGE_DAYS = 366

// Dates outside these days break the date math or Postgres, and no click can have one.
const EARLIEST_DAY = "2000-01-01"
const LATEST_DAY = "2099-12-31"
const BREAKDOWN_LIMIT = 10

const rangeFields = {
  from: z.iso
    .date()
    .optional()
    .describe("First local day, inclusive. Defaults to 29 days before the last day."),
  to: z.iso
    .date()
    .optional()
    .describe("Last local day, inclusive. Defaults to today in the workspace time zone."),
}

// Referrers are full URLs, so counting them whole would split one site across every page.
const REFERRER_HOST = Prisma.sql`lower(substring("referrer" from '^[a-zA-Z][a-zA-Z0-9+.-]*://(?:[^/?#@]*@)?([^/?#:]+)'))`

function countDays({ from, to }: Pick<DayRange, "from" | "to">) {
  return (Date.parse(to) - Date.parse(from)) / DAY_MS + 1
}

/** Resolves the days a stats query covers, both inclusive. Today is today in `timeZone`. */
function getDayRange({ from, to }: Partial<Pick<DayRange, "from" | "to">>, timeZone: string) {
  const lastDay = to ?? dayIn(Date.now(), timeZone)
  const range: DayRange = {
    from: from ?? shiftDayKey(lastDay, 1 - DEFAULT_RANGE_DAYS),
    to: lastDay,
    timeZone,
  }

  if (range.from < EARLIEST_DAY || range.to > LATEST_DAY) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Pick days between ${EARLIEST_DAY} and ${LATEST_DAY}.`,
    })
  }

  const days = countDays(range)

  if (days < 1 || days > MAX_RANGE_DAYS) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Pick a range of 1 to ${MAX_RANGE_DAYS} days.`,
    })
  }

  return range
}

/** The same number of days just before a range, which its clicks are compared with. */
function getPreviousRange(range: DayRange): DayRange {
  const days = countDays(range)

  return { ...range, from: shiftDayKey(range.from, -days), to: shiftDayKey(range.from, -1) }
}

/**
 * Selects the human clicks in a scope. Every branch starts from `linkId` or `domainId`, so it can
 * use a `Click` index. Clicks hold no workspace, and one `OR` across both columns would scan the
 * table, so a workspace is the union of its own domains and its links on shared domains. Root
 * clicks on a shared domain belong to no workspace.
 */
function selectClicks(scope: ClickScope, range?: DayRange) {
  const columns = Prisma.sql`click."linkId", click."clickedAt", click."country", click."device", click."browser", click."referrer"`
  const filter = range
    ? Prisma.sql`click."isBot" = false
        AND click."clickedAt" >= ${getZoneDayStart(range.from, range.timeZone)}
        AND click."clickedAt" < ${getZoneDayStart(shiftDayKey(range.to, 1), range.timeZone)}`
    : Prisma.sql`click."isBot" = false`

  switch (scope.type) {
    case "link":
      return Prisma.sql`
        SELECT ${columns} FROM "Click" click
        WHERE click."linkId" = ${scope.linkId} AND ${filter}`

    case "domain":
      return Prisma.sql`
        SELECT ${columns} FROM "Click" click
        WHERE click."domainId" = ${scope.domainId} AND ${filter}`

    case "sharedDomain":
      return Prisma.sql`
        SELECT ${columns} FROM "Click" click
        JOIN "Link" link ON link."id" = click."linkId"
        WHERE link."domainId" = ${scope.domainId}
          AND link."workspaceId" = ${scope.workspaceId}
          AND ${filter}`

    case "workspace":
      return Prisma.sql`
        SELECT ${columns} FROM "Click" click
        JOIN "Domain" domain ON domain."id" = click."domainId"
        WHERE domain."workspaceId" = ${scope.workspaceId} AND domain."shared" = false AND ${filter}
        UNION ALL
        SELECT ${columns} FROM "Click" click
        JOIN "Link" link ON link."id" = click."linkId"
        JOIN "Domain" domain ON domain."id" = link."domainId"
        WHERE link."workspaceId" = ${scope.workspaceId} AND domain."shared" = true AND ${filter}`
  }
}

/** Counts the clicks in a scope, within `range` when given and over its whole life otherwise. */
async function countClicks(db: PrismaClient, scope: ClickScope, range?: DayRange) {
  const [row] = await db.$queryRaw<{ clicks: bigint }[]>`
    SELECT count(*) AS clicks FROM (${selectClicks(scope, range)}) AS scoped
  `

  return Number(row?.clicks ?? 0)
}

async function getTimeline(db: PrismaClient, scope: ClickScope, range: DayRange) {
  const rows = await db.$queryRaw<{ date: string; clicks: bigint }[]>`
    SELECT to_char(${getZoneDay(Prisma.sql`"clickedAt"`, range.timeZone)}, 'YYYY-MM-DD') AS date, count(*) AS clicks
    FROM (${selectClicks(scope, range)}) AS scoped
    GROUP BY 1
  `
  const clicksByDate = new Map(rows.map(row => [row.date, Number(row.clicks)]))

  return Array.from({ length: countDays(range) }, (_, index) => {
    const date = shiftDayKey(range.from, index)

    return { date, clicks: clicksByDate.get(date) ?? 0 }
  })
}

/** Counts the top values of one column. A null value means the click did not have one. */
async function getBreakdown(
  db: PrismaClient,
  scope: ClickScope,
  range: DayRange,
  column: Prisma.Sql,
) {
  const rows = await db.$queryRaw<BreakdownRow[]>`
    SELECT ${column} AS value, count(*) AS clicks
    FROM (${selectClicks(scope, range)}) AS scoped
    GROUP BY 1
    ORDER BY clicks DESC, value
    LIMIT ${BREAKDOWN_LIMIT}
  `

  return rows.map(row => ({ value: row.value, clicks: Number(row.clicks) }))
}

async function getTopLinks(db: PrismaClient, scope: ClickScope, range: DayRange) {
  const rows = await db.$queryRaw<
    { id: string; hostname: string; slug: string; destination: string; clicks: bigint }[]
  >`
    SELECT link."id", domain."hostname"::text, link."slug"::text, link."destination", count(*) AS clicks
    FROM (${selectClicks(scope, range)}) AS scoped
    JOIN "Link" link ON link."id" = scoped."linkId"
    JOIN "Domain" domain ON domain."id" = link."domainId"
    GROUP BY link."id", domain."hostname"
    ORDER BY clicks DESC, link."id"
    LIMIT ${BREAKDOWN_LIMIT}
  `

  return rows.map(row => ({ ...row, clicks: Number(row.clicks) }))
}

/**
 * Builds the stats of one scope, with days in the workspace's zone. `importedClicks` has no dates,
 * so it counts toward `lifetimeClicks` and never toward the range. Bots appear in neither.
 * `previousClicks` counts the same number of days before the range, for the change against it.
 */
async function getStats(
  db: PrismaClient,
  scope: ClickScope,
  importedClicks: number,
  input: Partial<Pick<DayRange, "from" | "to">>,
  timeZone: string,
) {
  const range = getDayRange(input, timeZone)

  const [recordedClicks, previousClicks, timeline, links, countries, devices, browsers, referrers] =
    await Promise.all([
      countClicks(db, scope),
      countClicks(db, scope, getPreviousRange(range)),
      getTimeline(db, scope, range),
      getTopLinks(db, scope, range),
      getBreakdown(db, scope, range, Prisma.sql`"country"::text`),
      getBreakdown(db, scope, range, Prisma.sql`"device"`),
      getBreakdown(db, scope, range, Prisma.sql`"browser"`),
      getBreakdown(db, scope, range, REFERRER_HOST),
    ])

  return {
    lifetimeClicks: recordedClicks + importedClicks,
    importedClicks,
    clicks: sumBy(timeline, day => day.clicks),
    previousClicks,
    from: range.from,
    to: range.to,
    timeZone,
    timeline,
    links,
    countries,
    devices,
    browsers,
    referrers,
  }
}

async function sumLinkImports(db: PrismaClient, where: Prisma.LinkWhereInput) {
  const { _sum } = await db.link.aggregate({ where, _sum: { importedClicks: true } })

  return _sum.importedClicks ?? 0
}

const link = accessProcedure
  .route({
    method: "GET",
    path: "/workspaces/{workspaceId}/links/{linkId}/stats",
    operationId: "getLinkStats",
    summary: "Read link click statistics for up to 366 days.",
    description: "Requires stats:read.",
  })
  .input(
    workspaceInput.extend({ linkId: z.uuid().describe("The link to report on."), ...rangeFields }),
  )
  .use(requireAccess({ role: "member", scope: "stats:read" }))
  .output(linkStats)
  .handler(async ({ context, input }) => {
    const found = await context.db.link.findFirst({
      where: { id: input.linkId, workspaceId: context.workspace.id },
      select: {
        id: true,
        importedClicks: true,
        slug: true,
        destination: true,
        domainId: true,
        domain: { select: { hostname: true } },
      },
    })

    if (!found) {
      throw new ORPCError("NOT_FOUND", { message: "This link does not exist." })
    }

    requireDomainAccess(context, found.domainId)
    const scope = { type: "link", linkId: found.id } as const
    const stats = await getStats(
      context.db,
      scope,
      found.importedClicks,
      input,
      context.workspace.timezone,
    )

    return {
      ...stats,
      link: {
        slug: found.slug,
        destination: found.destination,
        domainId: found.domainId,
        hostname: found.domain.hostname,
      },
    }
  })

const domain = accessProcedure
  .route({
    method: "GET",
    path: "/workspaces/{workspaceId}/domains/{domainId}/stats",
    operationId: "getDomainStats",
    summary: "Read domain click statistics for up to 366 days.",
    description: "Requires stats:read.",
  })
  .input(
    workspaceInput.extend({
      domainId: z.uuid().describe("The domain to report on."),
      ...rangeFields,
    }),
  )
  .use(requireAccess({ role: "member", scope: "stats:read" }))
  .output(domainStats)
  .handler(async ({ context, input }) => {
    const workspaceId = context.workspace.id
    requireDomainAccess(context, input.domainId)
    const found = await context.db.domain.findFirst({
      where: {
        id: input.domainId,
        OR: [
          { workspaceId, shared: false },
          { shared: true, links: { some: { workspaceId } } },
        ],
      },
      select: { id: true, hostname: true, shared: true, importedClicks: true },
    })

    if (!found) {
      throw new ORPCError("NOT_FOUND", { message: "This domain does not exist." })
    }

    const linkImports = await sumLinkImports(context.db, { domainId: found.id, workspaceId })
    const timeZone = context.workspace.timezone
    const domain = { hostname: found.hostname, shared: found.shared }

    // A shared domain holds other workspaces' links, so a workspace sees only its own part of it.
    if (found.shared) {
      const scope = { type: "sharedDomain", domainId: found.id, workspaceId } as const

      return { ...(await getStats(context.db, scope, linkImports, input, timeZone)), domain }
    }

    const scope = { type: "domain", domainId: found.id } as const
    const importedClicks = linkImports + found.importedClicks

    return { ...(await getStats(context.db, scope, importedClicks, input, timeZone)), domain }
  })

const workspace = accessProcedure
  .route({
    method: "GET",
    path: "/workspaces/{workspaceId}/stats",
    operationId: "getWorkspaceStats",
    summary: "Read workspace click statistics for up to 366 days.",
    description: "Requires stats:read.",
  })
  .input(workspaceInput.extend(rangeFields))
  .use(requireAccess({ role: "member", scope: "stats:read" }))
  .output(workspaceStats)
  .handler(async ({ context, input }) => {
    const workspaceId = context.workspace.id
    const domainId = context.domainLimit ?? undefined
    const [linkImports, { _sum }] = await Promise.all([
      sumLinkImports(context.db, { workspaceId, domainId }),
      context.db.domain.aggregate({
        where: { workspaceId, shared: false, id: domainId },
        _sum: { importedClicks: true },
      }),
    ])
    const importedClicks = linkImports + (_sum.importedClicks ?? 0)

    return getStats(
      context.db,
      domainId ? { type: "domain", domainId } : { type: "workspace", workspaceId },
      importedClicks,
      input,
      context.workspace.timezone,
    )
  })

export const statsRouter = { link, domain, workspace }
