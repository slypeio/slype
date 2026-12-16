import { createHash } from "node:crypto"
import { ORPCError } from "@orpc/server"
import { API_KEY_SCOPES, apiKeySchema, workspaceGrantSchema } from "@slype/core/api-keys"
import { hasRole, type MemberRole } from "@slype/core/members"
import { Prisma } from "@slype/database/client"
import { z } from "zod"
import { generateApiKey } from "../../lib/api-keys"
import { addWorkspaceGrant, replaceWorkspaceGrants } from "../grants"
import { accessProcedure, authedProcedure, requireRole, workspaceInput } from "../procedures"
import { workspaceAccess } from "../responses"

const keyInput = z.object({ apiKeyId: z.uuid() })
const keyFields = { id: true, name: true, createdAt: true } as const
const grantFields = { workspaceId: true, scopes: true, domainId: true } as const
const personalFields = {
  ...keyFields,
  grants: { select: grantFields, orderBy: { workspaceId: "asc" } },
} satisfies Prisma.CredentialSelect

function getVersion({
  name,
  grants,
}: Prisma.CredentialGetPayload<{ select: typeof personalFields }>) {
  return createHash("sha256")
    .update(JSON.stringify([name, grants]))
    .digest("hex")
}

function keyNotFound() {
  return new ORPCError("NOT_FOUND", { message: "That API key does not exist." })
}

/** Domain administration follows the owner's current role, even for an older key. */
function getEffectiveScopes(scopes: string[], role: MemberRole) {
  return API_KEY_SCOPES.filter(
    scope => scopes.includes(scope) && (scope !== "domains:write" || hasRole(role, "admin")),
  )
}

export const discoverWorkspaces = accessProcedure
  .route({
    method: "GET",
    path: "/workspaces",
    operationId: "listWorkspaces",
    summary: "List workspaces and permissions for this key.",
  })
  .output(z.array(workspaceAccess))
  .handler(async ({ context }) => {
    if (context.caller.kind !== "credential") {
      throw new ORPCError("UNAUTHORIZED")
    }

    const { id, ownerId, legacyWorkspaceId } = context.caller.credential
    const grants = await context.db.workspaceGrant.findMany({
      where: { credentialId: id, workspaceId: legacyWorkspaceId ?? undefined },
      select: {
        scopes: true,
        domainId: true,
        domain: { select: { workspaceId: true, shared: true } },
        workspace: {
          select: {
            id: true,
            name: true,
            memberships: {
              where: { userId: ownerId ?? { in: [] } },
              select: { role: true },
              take: 1,
            },
          },
        },
      },
      orderBy: { workspaceId: "asc" },
    })

    return grants.flatMap(({ workspace, domain, domainId, scopes }) => {
      const role = ownerId ? workspace.memberships[0]?.role : "member"
      if (!role || (domain && (domain.workspaceId !== workspace.id || domain.shared))) {
        return []
      }
      return [
        {
          id: workspace.id,
          name: workspace.name,
          domainId,
          scopes: getEffectiveScopes(scopes, role),
        },
      ]
    })
  })

const personal = authedProcedure.handler(async ({ context }) => {
  const keys = await context.db.credential.findMany({
    where: { ownerId: context.user.id, apiKey: { isNot: null } },
    select: { ...personalFields, apiKey: { select: { prefix: true, lastUsedAt: true } } },
    orderBy: { id: "desc" },
  })

  return keys.map(({ apiKey, ...key }) => ({
    ...key,
    prefix: apiKey?.prefix ?? null,
    lastUsedAt: apiKey?.lastUsedAt ?? null,
    version: getVersion(key),
  }))
})

const list = authedProcedure
  .input(workspaceInput)
  .use(requireRole("admin"))
  .handler(async ({ context }) => {
    const grants = await context.db.workspaceGrant.findMany({
      where: { workspaceId: context.workspace.id, credential: { apiKey: { isNot: null } } },
      select: {
        scopes: true,
        domainId: true,
        credential: {
          select: {
            ...keyFields,
            apiKey: { select: { prefix: true } },
            owner: {
              select: {
                name: true,
                memberships: {
                  where: { workspaceId: context.workspace.id },
                  select: { role: true },
                },
              },
            },
          },
        },
      },
      orderBy: { credentialId: "desc" },
    })

    return grants.map(({ credential: { owner, apiKey, ...key }, domainId, scopes }) => ({
      ...key,
      prefix: apiKey?.prefix ?? null,
      domainId,
      scopes: getEffectiveScopes(scopes, owner?.memberships[0]?.role ?? "member"),
      createdBy: owner ? { name: owner.name } : null,
    }))
  })

// Keep the single-workspace input for dashboards open during an upgrade.
const singleKey = workspaceGrantSchema
  .extend({
    name: apiKeySchema.shape.name,
    domainId: z.uuid().optional(),
    grants: z.never().optional(),
  })
  .transform(({ name, workspaceId, scopes, domainId }) => ({
    name,
    grants: [{ workspaceId, scopes, domainId: domainId ?? null }],
  }))

const create = authedProcedure
  .input(z.union([apiKeySchema, singleKey]))
  .handler(async ({ context, input }) => {
    const { name, grants } = input
    const { key, hashedKey, prefix } = generateApiKey()
    const userId = context.user.id
    const apiKey = await context.db.$transaction(async transaction => {
      const credential = await transaction.credential.create({
        data: { ownerId: userId, name, apiKey: { create: { hashedKey, prefix } } },
        select: keyFields,
      })
      const saved = []
      for (const grant of grants) {
        saved.push(
          await addWorkspaceGrant(transaction, { ...grant, userId, credentialId: credential.id }),
        )
      }
      return { ...credential, ...(saved.length === 1 ? saved[0] : {}) }
    })

    context.analytics.track({
      event: "api_key_created",
      userId,
      properties: {
        workspaceCount: grants.length,
        domainLimitedCount: grants.filter(grant => grant.domainId !== null).length,
      },
    })

    return { ...apiKey, key }
  })

function accessChanged() {
  return new ORPCError("CONFLICT", {
    message: "Access changed. Reload the page and review the key again.",
  })
}

const update = authedProcedure
  .input(apiKeySchema.extend({ ...keyInput.shape, version: z.string() }))
  .handler(async ({ context, input }) => {
    const { apiKeyId: id, name, grants, version } = input
    const ownerId = context.user.id
    try {
      // Read the grants and apply the edit against one snapshot. Revocation locks grants first.
      await context.db.$transaction(
        async transaction => {
          const current = await transaction.credential.findUnique({
            where: { id, ownerId, apiKey: { isNot: null } },
            select: personalFields,
          })

          if (!current) {
            throw keyNotFound()
          }
          if (getVersion(current) !== version) {
            throw accessChanged()
          }
          await replaceWorkspaceGrants(transaction, ownerId, id, current.grants, grants)
          await transaction.credential.update({ where: { id }, data: { name } })
        },
        { isolationLevel: "Serializable" },
      )
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2034", "P2002", "P2025"].includes(error.code)
      ) {
        throw accessChanged()
      }
      throw error
    }
  })

const revokePersonal = authedProcedure.input(keyInput).handler(async ({ context, input }) => {
  const { count } = await context.db.credential.deleteMany({
    where: { id: input.apiKeyId, ownerId: context.user.id, apiKey: { isNot: null } },
  })
  if (!count) {
    throw keyNotFound()
  }
})

const revoke = authedProcedure
  .input(workspaceInput.extend(keyInput.shape))
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    const { count } = await context.db.workspaceGrant.deleteMany({
      where: {
        credentialId: input.apiKeyId,
        workspaceId: context.workspace.id,
        credential: { apiKey: { isNot: null } },
      },
    })
    if (!count) {
      throw keyNotFound()
    }
  })

export const apiKeysRouter = { personal, list, create, update, revokePersonal, revoke }
