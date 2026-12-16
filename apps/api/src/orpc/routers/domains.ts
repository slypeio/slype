import { ORPCError } from "@orpc/server"
import { domainUrlSchema } from "@slype/core/domain"
import {
  type DomainModel as Domain,
  findDomainByHostname,
  Prisma,
  type PrismaClient,
} from "@slype/database/client"
import { uniq } from "@underpin/utils"
import { z } from "zod"
import { parseHostname } from "../../lib/hostname"
import type { Analytics } from "../../services/analytics/client"
import { checkVerificationRecord, getVerificationRecord } from "../../services/domains/dns"
import {
  addToSetup,
  deleteDomainRow,
  type DomainServices,
  markVerified,
  refreshSetupState,
} from "../../services/domains/verification"
import {
  accessProcedure,
  type Caller,
  getCallerIdentity,
  requireAccess,
  requireDomainAccess,
  authedProcedure,
  requireRole,
  withConflictMessage,
  workspaceInput,
} from "../procedures"
import { domainSummary, domainResponse } from "../responses"

interface DomainScope {
  db: PrismaClient
  workspace: { id: string }
}

interface DomainResponseScope {
  workspace: { id: string }
  domains: DomainServices
}

const IN_USE_MESSAGE = "That domain is in use."
const NOT_FOUND_MESSAGE = "That domain does not exist."

const hostnameSchema = z.string().transform((value, context) => {
  const hostname = parseHostname(value)

  if (!hostname) {
    context.addIssue({ code: "custom", message: "Enter a hostname, such as go.acme.com." })
    return z.NEVER
  }

  return hostname
})

export const urlSchema = domainUrlSchema.nullable().optional()

interface DomainActor {
  analytics: Analytics
  caller: Caller
  workspace: { id: string }
}

function trackDomainAdded({ analytics, caller, workspace }: DomainActor, domainId: string) {
  analytics.track({
    event: "domain_added",
    userId: getCallerIdentity(caller).userId,
    properties: { workspaceId: workspace.id, domainId },
  })
}

function trackDomainVerified({ analytics, caller, workspace }: DomainActor, domainId: string) {
  analytics.track({
    event: "domain_verified",
    userId: getCallerIdentity(caller).userId,
    properties: { workspaceId: workspace.id, domainId, by: "user" },
  })
}

const domainInput = workspaceInput.extend({
  domainId: z.uuid().describe("Domain ID returned by listDomains."),
})

/** The workspace's own order: placed domains first, then the rest by when they were added. */
const domainOrder = [
  { position: { sort: "asc", nulls: "last" } },
  { createdAt: "asc" },
] satisfies Prisma.DomainOrderByWithRelationInput[]

function isRecordMissing(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025"
}

/**
 * How the hostname reaches the TLS server, for a setup with a fixed target such as Cloudflare. Null
 * on a self-hosted install, where the owner points the hostname at their own server.
 */
function findRouting(domain: Domain, services: DomainServices) {
  const record = services.setup.findRoutingRecord(domain.hostname)

  if (!record) {
    return null
  }

  // A pending domain has no hostname at the TLS server yet, so it has no status to show.
  const isVerified = domain.verificationStatus === "verified"

  return {
    record,
    status: isVerified ? (domain.setupStatus ?? "pending") : null,
    detail: isVerified ? domain.setupDetail : null,
  }
}

/** Refreshes the TLS server's state, which a failed call must never turn into a failed check. */
async function refreshSetupStateOrLog(db: PrismaClient, services: DomainServices, domain: Domain) {
  try {
    await refreshSetupState(db, services, domain)
  } catch (error) {
    console.error(`Could not read the TLS server's state for ${domain.hostname}`, error)
  }
}

function toDomainResponse(domain: Domain, { workspace, domains }: DomainResponseScope) {
  return {
    id: domain.id,
    hostname: domain.hostname,
    createdAt: domain.createdAt,
    verificationStatus: domain.verificationStatus,
    verifiedAt: domain.verifiedAt,
    lastCheckedAt: domain.lastCheckedAt,
    // The domain was proven once and its record has since gone, so the dashboard warns the owner.
    isDnsLost: domain.verificationStatus === "pending" && domain.verifiedAt !== null,
    rootUrl: domain.rootUrl,
    notFoundUrl: domain.notFoundUrl,
    record: getVerificationRecord(workspace.id, domain.hostname),
    routing: findRouting(domain, domains),
  }
}

/** Loads a domain inside the workspace, and answers 404 for any other workspace's domain. */
async function getWorkspaceDomain({ db, workspace }: DomainScope, domainId: string) {
  const domain = await db.domain.findFirst({
    where: { id: domainId, workspaceId: workspace.id },
    include: { _count: { select: { links: true } } },
  })

  if (!domain) {
    throw new ORPCError("NOT_FOUND", { message: NOT_FOUND_MESSAGE })
  }

  return domain
}

const list = authedProcedure
  .input(workspaceInput)
  .use(requireRole("member"))
  .handler(async ({ context }) => {
    const domains = await context.db.domain.findMany({
      where: { workspaceId: context.workspace.id },
      include: { _count: { select: { links: true } } },
      orderBy: domainOrder,
    })

    return domains.map(domain => ({
      ...toDomainResponse(domain, context),
      linkCount: domain._count.links,
    }))
  })

/**
 * The domains a new link can go on: the workspace's own, then each verified shared domain. Shared
 * domains stay out of `list`, because the workspace cannot verify, edit or delete them.
 */
const listForLinks = accessProcedure
  .route({
    method: "GET",
    path: "/workspaces/{workspaceId}/domains",
    operationId: "listDomains",
    summary: "List workspace domains and verified shared domains.",
    description: "Requires domains:read.",
  })
  .input(workspaceInput)
  .use(requireAccess({ role: "member", scope: "domains:read" }))
  .output(z.array(domainSummary))
  .handler(({ context }) =>
    context.db.domain.findMany({
      where: {
        id: context.domainLimit ?? undefined,
        OR: [
          { workspaceId: context.workspace.id },
          { shared: true, verificationStatus: "verified" },
        ],
      },
      select: { id: true, hostname: true, verificationStatus: true, shared: true },
      orderBy: [{ shared: "asc" }, ...domainOrder],
    }),
  )

async function getDomainDetails(context: DomainScope & DomainResponseScope, domainId: string) {
  const domain = await getWorkspaceDomain(context, domainId)
  return { ...toDomainResponse(domain, context), linkCount: domain._count.links }
}

const get = authedProcedure
  .input(domainInput)
  .use(requireRole("member"))
  .handler(({ context, input }) => getDomainDetails(context, input.domainId))

export const domainSetup = accessProcedure
  .route({
    method: "GET",
    path: "/workspaces/{workspaceId}/domains/{domainId}",
    operationId: "getDomainSetup",
    summary: "Read verification records, routing and redirects for a workspace domain.",
    description: "Requires domains:write.",
  })
  .input(domainInput)
  .use(requireAccess({ role: "admin", scope: "domains:write" }))
  .output(domainResponse.extend({ linkCount: z.number() }))
  .handler(({ context, input }) => {
    requireDomainAccess(context, input.domainId)
    return getDomainDetails(context, input.domainId)
  })

const redirectFields = {
  rootUrl: urlSchema.describe("Destination for the domain root. Send null to clear it."),
  notFoundUrl: urlSchema.describe("Destination for missing links. Send null to clear it."),
}

const create = accessProcedure
  .route({
    method: "POST",
    path: "/workspaces/{workspaceId}/domains",
    operationId: "createDomain",
    summary: "Add a domain to the workspace.",
    description: "Requires domains:write.",
    successStatus: 201,
  })
  .input(
    workspaceInput.extend({
      hostname: hostnameSchema.describe("Hostname to add, without the protocol or path."),
      ...redirectFields,
    }),
  )
  .use(requireAccess({ role: "admin", scope: "domains:write", workspaceWide: true }))
  .output(domainResponse)
  .handler(async ({ context, input }) => {
    const { db, domains, workspace } = context
    const { hostname, rootUrl, notFoundUrl } = input
    const data = { workspaceId: workspace.id, hostname, rootUrl, notFoundUrl }

    if (hostname === domains.dashboardHostname) {
      throw new ORPCError("BAD_REQUEST", { message: "This hostname serves the dashboard." })
    }

    const existing = await findDomainByHostname(db, hostname)

    if (existing?.workspaceId === workspace.id) {
      throw new ORPCError("CONFLICT", { message: "This workspace already has that domain." })
    }

    if (existing && (existing.verificationStatus === "verified" || existing.shared)) {
      throw new ORPCError("CONFLICT", { message: IN_USE_MESSAGE })
    }

    if (!existing) {
      const domain = await withConflictMessage(IN_USE_MESSAGE, () => db.domain.create({ data }))

      domains.invalidateDomain(hostname)
      trackDomainAdded(context, domain.id)

      return toDomainResponse(domain, context)
    }

    // Only a claim that never proved ownership can be taken over. A pending domain that was verified
    // once belongs to a real owner who lost a DNS record, and it holds their links and clicks.
    if (existing.verifiedAt !== null) {
      throw new ORPCError("CONFLICT", {
        message: "That domain belongs to another workspace, which must delete it first.",
      })
    }

    // Another workspace holds the hostname without proof, so proof from this one replaces it.
    // Otherwise anyone could block the real owner by adding a hostname first.
    const check = await checkVerificationRecord(domains.resolver, workspace.id, hostname)

    if (check !== "found") {
      throw new ORPCError("CONFLICT", {
        message: "Another workspace claimed that domain. Add this DNS record to take it over.",
        data: { record: getVerificationRecord(workspace.id, hostname) },
      })
    }

    const now = new Date()
    const domain = await db.$transaction(async transaction => {
      // The old row goes rather than moves, because its links would start serving on this domain.
      const { count } = await transaction.domain.deleteMany({
        where: { id: existing.id, verificationStatus: "pending", verifiedAt: null },
      })

      if (count === 0) {
        throw new ORPCError("CONFLICT", { message: IN_USE_MESSAGE })
      }

      return transaction.domain.create({
        data: { ...data, verificationStatus: "verified", verifiedAt: now, lastCheckedAt: now },
      })
    })

    domains.invalidateDomain(hostname)
    // A refused add is already on the row, so asking again at once would only count a second refusal.
    if (await addToSetup(db, domains, domain)) {
      await refreshSetupStateOrLog(db, domains, domain)
    }

    // Proof of ownership took over an unproven claim, so the domain is verified as it is added.
    trackDomainAdded(context, domain.id)
    trackDomainVerified(context, domain.id)

    return toDomainResponse(await getWorkspaceDomain(context, domain.id), context)
  })

const verify = accessProcedure
  .route({
    method: "POST",
    path: "/workspaces/{workspaceId}/domains/{domainId}/verify",
    operationId: "verifyDomain",
    summary: "Check domain ownership and refresh routing.",
    description: "Requires domains:write.",
  })
  .input(domainInput)
  .use(requireAccess({ role: "admin", scope: "domains:write" }))
  .output(domainResponse.extend({ check: z.enum(["found", "missing", "unknown"]) }))
  .handler(async ({ context, input }) => {
    requireDomainAccess(context, input.domainId)
    const domain = await getWorkspaceDomain(context, input.domainId)

    // A verified domain has nothing left to prove, so a check asks the TLS server for news instead.
    if (domain.verificationStatus === "verified") {
      await refreshSetupStateOrLog(context.db, context.domains, domain)

      const refreshed = await getWorkspaceDomain(context, input.domainId)

      return {
        ...toDomainResponse(refreshed, context),
        check: "found" as const,
      }
    }

    const { resolver } = context.domains
    const check = await checkVerificationRecord(resolver, context.workspace.id, domain.hostname)

    if (check !== "found") {
      return { ...toDomainResponse(domain, context), check }
    }

    const result = await markVerified(context.db, context.domains, domain)

    if (result.verified) {
      trackDomainVerified(context, domain.id)
    }

    // A refused add is already on the row, so asking again at once would only count a second refusal.
    if (result.addedToSetup) {
      await refreshSetupStateOrLog(context.db, context.domains, domain)
    }

    const verified = await getWorkspaceDomain(context, input.domainId)

    return { ...toDomainResponse(verified, context), check }
  })

const update = accessProcedure
  .route({
    method: "PATCH",
    path: "/workspaces/{workspaceId}/domains/{domainId}",
    operationId: "updateDomain",
    summary: "Set the root and missing link redirects.",
    description: "Requires domains:write.",
  })
  .input(domainInput.extend(redirectFields))
  .use(requireAccess({ role: "admin", scope: "domains:write" }))
  .output(domainResponse)
  .handler(async ({ context, input }) => {
    requireDomainAccess(context, input.domainId)
    try {
      const domain = await context.db.domain.update({
        where: { id: input.domainId, workspaceId: context.workspace.id },
        data: { rootUrl: input.rootUrl, notFoundUrl: input.notFoundUrl },
      })

      context.domains.invalidateDomain(domain.hostname)

      return toDomainResponse(domain, context)
    } catch (error) {
      if (isRecordMissing(error)) {
        throw new ORPCError("NOT_FOUND", { message: NOT_FOUND_MESSAGE })
      }

      throw error
    }
  })

const remove = accessProcedure
  .route({
    method: "DELETE",
    path: "/workspaces/{workspaceId}/domains/{domainId}",
    operationId: "deleteDomain",
    summary: "Delete a domain and its links and clicks.",
    description: "Requires domains:write.",
    successStatus: 204,
  })
  .input(
    domainInput.extend({
      confirmHostname: hostnameSchema.describe("Type the current hostname to confirm deletion."),
    }),
  )
  .use(requireAccess({ role: "admin", scope: "domains:write" }))
  .output(z.void())
  .handler(async ({ context, input }) => {
    requireDomainAccess(context, input.domainId)
    const { hostname } = await getWorkspaceDomain(context, input.domainId)

    // Deleting a domain also deletes its links and clicks, so the caller must type the hostname.
    if (input.confirmHostname !== hostname.toLowerCase()) {
      throw new ORPCError("BAD_REQUEST", { message: "Type the domain's hostname to delete it." })
    }

    await deleteDomainRow(context.db, context.domains, {
      id: input.domainId,
      workspaceId: context.workspace.id,
      hostname,
    })
  })

/**
 * Saves the workspace's order of its domains, first to last. The dashboard sends every domain in
 * its new order. An ID from another workspace changes nothing.
 */
const reorder = authedProcedure
  .input(workspaceInput.extend({ domainIds: z.array(z.uuid()).max(1000) }))
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    const domainIds = uniq(input.domainIds)

    // One transaction, so a reader never sees half of a move.
    await context.db.$transaction(
      domainIds.map((id, position) =>
        context.db.domain.updateMany({
          where: { id, workspaceId: context.workspace.id },
          data: { position },
        }),
      ),
    )
  })

export const domainsRouter = {
  list,
  listForLinks,
  get,
  create,
  verify,
  update,
  delete: remove,
  reorder,
}
