import type { Prisma, PrismaClient } from "@wend/database/client"
import type { PostgresLinkLookup } from "@wend/redirect/postgres"
import { parseHostname } from "~/server/domains/hostname"
import type { DomainServices } from "~/server/domains/verification"
import type { DubSnapshot } from "~/server/importers/dub/client"
import { type ImportPlan, planImport, type WendState } from "~/server/importers/dub/plan"
import { getUpsertOutboxData } from "~/server/rpc/links"

// A full import is a few bulk writes, and this leaves room for a slow disk.
const TRANSACTION_TIMEOUT_MS = 120_000

interface ImportOptions {
  db: PrismaClient
  snapshot: DubSnapshot
  dashboardHostname?: string
}

interface PreviewOptions extends ImportOptions {
  workspaceId: string | null
}

interface ApplyOptions extends ImportOptions {
  workspaceId: string
  linkLookup: Pick<PostgresLinkLookup, "invalidateLink">
  domains: Pick<DomainServices, "invalidateDomain">
}

async function loadState(
  db: Prisma.TransactionClient,
  workspaceId: string | null,
  snapshot: DubSnapshot,
): Promise<WendState> {
  const hostnames = snapshot.domains.flatMap(domain => parseHostname(domain.slug) ?? [])
  const domains = await db.domain.findMany({
    where: { hostname: { in: hostnames } },
    select: {
      id: true,
      workspaceId: true,
      hostname: true,
      shared: true,
      rootUrl: true,
      notFoundUrl: true,
    },
  })
  const ownDomains = domains.filter(domain => domain.workspaceId === workspaceId && !domain.shared)

  // Every link on these domains counts, because a slug is unique per domain.
  const links = await db.link.findMany({
    where: { domainId: { in: ownDomains.map(domain => domain.id) } },
    select: {
      id: true,
      workspaceId: true,
      domainId: true,
      slug: true,
      destination: true,
      status: true,
      importedClicks: true,
    },
  })
  const tags = workspaceId
    ? await db.tag.findMany({ where: { workspaceId }, select: { id: true, name: true } })
    : []

  return { domains, links, tags }
}

/**
 * Reports what an import would do. The transaction is read-only, so Postgres refuses any write
 * that reaches it, whatever the code above it does.
 */
export function previewDubImport({ db, snapshot, workspaceId, dashboardHostname }: PreviewOptions) {
  return db.$transaction(async transaction => {
    await transaction.$executeRaw`SET TRANSACTION READ ONLY`

    const state = await loadState(transaction, workspaceId, snapshot)

    return planImport({ snapshot, state, workspaceId, dashboardHostname }).report
  })
}

async function saveDomains(
  db: Prisma.TransactionClient,
  workspaceId: string,
  { domains }: ImportPlan,
) {
  const domainIds = new Map<string, string>()

  for (const domain of domains) {
    const { id, hostname, importedClicks, rootUrl, notFoundUrl } = domain

    if (!id) {
      // A pending domain serves nothing until its owner verifies it while moving DNS. A verified
      // row with no TXT record would be demoted by the background check.
      const created = await db.domain.create({
        data: {
          workspaceId,
          hostname,
          verificationStatus: "pending",
          importedClicks: importedClicks ?? 0,
          rootUrl,
          notFoundUrl,
        },
      })

      domainIds.set(hostname, created.id)
      continue
    }

    domainIds.set(hostname, id)

    await db.domain.update({
      where: { id },
      data: { importedClicks: importedClicks ?? undefined, rootUrl, notFoundUrl },
    })
  }

  return domainIds
}

async function saveTags(db: Prisma.TransactionClient, workspaceId: string, plan: ImportPlan) {
  await db.tag.createMany({
    data: plan.tags.map(name => ({ workspaceId, name })),
    skipDuplicates: true,
  })

  const tags = await db.tag.findMany({ where: { workspaceId } })

  return new Map(tags.map(tag => [tag.name, tag.id]))
}

async function saveLinks(
  db: Prisma.TransactionClient,
  workspaceId: string,
  plan: ImportPlan,
  domainIds: Map<string, string>,
  tagIds: Map<string, string>,
) {
  const rows = plan.newLinks.map(({ hostname, tags: _tags, ...link }) => ({
    ...link,
    workspaceId,
    domainId: domainIds.get(hostname) ?? "",
  }))
  const created = await db.link.createManyAndReturn({ data: rows })
  const createdIds = new Map(
    created.map(link => [`${link.domainId}/${link.slug.toLowerCase()}`, link.id]),
  )

  await db.linkTag.createMany({
    data: plan.newLinks.flatMap(link => {
      const domainId = domainIds.get(link.hostname)
      const linkId = createdIds.get(`${domainId}/${link.slug.toLowerCase()}`) ?? ""

      return link.tags.map(name => ({ linkId, tagId: tagIds.get(name) ?? "" }))
    }),
  })

  const hostnames = new Map([...domainIds].map(([hostname, id]) => [id, hostname]))

  await db.outbox.createMany({
    data: created.map(link =>
      getUpsertOutboxData({ ...link, domain: { hostname: hostnames.get(link.domainId) ?? "" } }),
    ),
  })

  // Only the click total changes here, and neither the cache nor `Outbox` holds that.
  for (const { id, importedClicks } of plan.clickUpdates) {
    await db.link.update({ where: { id }, data: { importedClicks } })
  }

  return created
}

/**
 * Saves an import in one transaction, so a failure leaves nothing behind and a rerun starts clean.
 * Caches clear after the commit, because a visit before it would cache the old value again.
 */
export async function applyDubImport(options: ApplyOptions) {
  const { db, snapshot, workspaceId, dashboardHostname, linkLookup, domains } = options

  const { plan, created, domainIds } = await db.$transaction(
    async transaction => {
      // The same lock as `getWritableLink`, so an overlapping block or rename waits for this import.
      await transaction.$queryRaw`
        SELECT id FROM "Link" WHERE "workspaceId" = ${workspaceId} FOR UPDATE
      `

      const state = await loadState(transaction, workspaceId, snapshot)
      const plan = planImport({ snapshot, state, workspaceId, dashboardHostname })
      const domainIds = await saveDomains(transaction, workspaceId, plan)
      const tagIds = await saveTags(transaction, workspaceId, plan)
      const created = await saveLinks(transaction, workspaceId, plan, domainIds, tagIds)

      return { plan, created, domainIds }
    },
    { timeout: TRANSACTION_TIMEOUT_MS },
  )

  for (const hostname of domainIds.keys()) {
    domains.invalidateDomain(hostname)
  }

  for (const { domainId, slug } of created) {
    linkLookup.invalidateLink(domainId, slug)
  }

  return plan.report
}
