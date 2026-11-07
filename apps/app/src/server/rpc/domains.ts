import { ORPCError } from "@orpc/server"
import { domainUrlSchema } from "@wend/core/domain"
import {
  type DomainModel as Domain,
  findDomainByHostname,
  Prisma,
  type PrismaClient,
} from "@wend/database/client"
import { z } from "zod"
import { checkVerificationRecord, getVerificationRecord } from "~/server/domains/dns"
import { parseHostname } from "~/server/domains/hostname"
import { markVerified } from "~/server/domains/verification"
import {
  authedProcedure,
  isUniqueConflict,
  requireRole,
  workspaceInput,
} from "~/server/rpc/procedures"

interface DomainScope {
  db: PrismaClient
  workspace: { id: string }
}

const hostnameSchema = z.string().transform((value, context) => {
  const hostname = parseHostname(value)

  if (!hostname) {
    context.addIssue({ code: "custom", message: "Enter a hostname, such as go.acme.com." })
    return z.NEVER
  }

  return hostname
})

export const urlSchema = domainUrlSchema.nullable().optional()

const domainInput = workspaceInput.extend({ domainId: z.uuid() })

function isRecordMissing(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025"
}

function toDomainResponse(domain: Domain, workspaceId: string) {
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
    record: getVerificationRecord(workspaceId, domain.hostname),
  }
}

/** Loads a domain inside the workspace, and answers 404 for any other workspace's domain. */
async function getWorkspaceDomain({ db, workspace }: DomainScope, domainId: string) {
  const domain = await db.domain.findFirst({
    where: { id: domainId, workspaceId: workspace.id },
    include: { _count: { select: { links: true } } },
  })

  if (!domain) {
    throw new ORPCError("NOT_FOUND", { message: "That domain does not exist." })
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
      orderBy: { createdAt: "asc" },
    })

    return domains.map(domain => ({
      ...toDomainResponse(domain, context.workspace.id),
      linkCount: domain._count.links,
    }))
  })

const get = authedProcedure
  .input(domainInput)
  .use(requireRole("member"))
  .handler(async ({ context, input }) => {
    const domain = await getWorkspaceDomain(context, input.domainId)

    return { ...toDomainResponse(domain, context.workspace.id), linkCount: domain._count.links }
  })

const create = authedProcedure
  .input(
    workspaceInput.extend({
      hostname: hostnameSchema,
      rootUrl: urlSchema,
      notFoundUrl: urlSchema,
    }),
  )
  .use(requireRole("admin"))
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
      throw new ORPCError("CONFLICT", { message: "That domain is in use." })
    }

    if (!existing) {
      try {
        const domain = await db.domain.create({ data })

        domains.invalidateDomain(hostname)

        return toDomainResponse(domain, workspace.id)
      } catch (error) {
        if (isUniqueConflict(error)) {
          throw new ORPCError("CONFLICT", { message: "That domain is in use." })
        }

        throw error
      }
    }

    // Only a claim that never proved ownership can be taken over. A pending domain that was verified
    // once belongs to a real owner who lost a DNS record, and it holds their links and clicks.
    if (existing && existing.verifiedAt !== null) {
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
        throw new ORPCError("CONFLICT", { message: "That domain is in use." })
      }

      return transaction.domain.create({
        data: { ...data, verificationStatus: "verified", verifiedAt: now, lastCheckedAt: now },
      })
    })

    domains.invalidateDomain(hostname)
    await domains.setup.addDomain(hostname)

    return toDomainResponse(domain, workspace.id)
  })

const verify = authedProcedure
  .input(domainInput)
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    const domain = await getWorkspaceDomain(context, input.domainId)

    if (domain.verificationStatus === "verified") {
      return { ...toDomainResponse(domain, context.workspace.id), check: "found" as const }
    }

    const { resolver } = context.domains
    const check = await checkVerificationRecord(resolver, context.workspace.id, domain.hostname)

    if (check !== "found") {
      return { ...toDomainResponse(domain, context.workspace.id), check }
    }

    await markVerified(context.db, context.domains, domain)

    const verified = await getWorkspaceDomain(context, input.domainId)

    return { ...toDomainResponse(verified, context.workspace.id), check }
  })

const update = authedProcedure
  .input(domainInput.extend({ rootUrl: urlSchema, notFoundUrl: urlSchema }))
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    try {
      const domain = await context.db.domain.update({
        where: { id: input.domainId, workspaceId: context.workspace.id },
        data: { rootUrl: input.rootUrl, notFoundUrl: input.notFoundUrl },
      })

      context.domains.invalidateDomain(domain.hostname)

      return toDomainResponse(domain, context.workspace.id)
    } catch (error) {
      if (isRecordMissing(error)) {
        throw new ORPCError("NOT_FOUND", { message: "That domain does not exist." })
      }

      throw error
    }
  })

const remove = authedProcedure
  .input(domainInput.extend({ confirmHostname: hostnameSchema }))
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    const { hostname } = await getWorkspaceDomain(context, input.domainId)

    // Deleting a domain also deletes its links and clicks, so the caller must type the hostname.
    if (input.confirmHostname !== hostname.toLowerCase()) {
      throw new ORPCError("BAD_REQUEST", { message: "Type the domain's hostname to delete it." })
    }

    await context.db.domain.deleteMany({
      where: { id: input.domainId, workspaceId: context.workspace.id },
    })

    context.domains.invalidateDomain(hostname)
    await context.domains.setup.removeDomain(hostname)
  })

export const domainsRouter = {
  list,
  get,
  create,
  verify,
  update,
  delete: remove,
}
