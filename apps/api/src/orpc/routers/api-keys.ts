import { ORPCError } from "@orpc/server"
import { API_KEY_SCOPES } from "@slype/core/api-keys"
import { createTextSchema } from "@slype/core/links"
import { z } from "zod"
import { generateApiKey, hashApiKey } from "../../lib/api-keys"
import { authedProcedure, lockMembership, requireRole, workspaceInput } from "../procedures"

// These procedures take a session only, so a leaked key can never create a wider one.

const apiKeyFields = {
  id: true,
  name: true,
  scopes: true,
  domainId: true,
  createdAt: true,
  createdBy: { select: { name: true } },
} as const

const list = authedProcedure
  .input(workspaceInput)
  .use(requireRole("admin"))
  .handler(({ context }) => {
    return context.db.apiKey.findMany({
      where: { workspaceId: context.workspace.id },
      select: apiKeyFields,
      orderBy: { id: "desc" },
    })
  })

const create = authedProcedure
  .input(
    workspaceInput.extend({
      name: createTextSchema(100),
      scopes: z.array(z.enum(API_KEY_SCOPES)).min(1),
      domainId: z.uuid().optional(),
    }),
  )
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    const { domainId, name, scopes } = input

    if (domainId) {
      // A shared domain has no workspace, so it fails here too.
      const domain = await context.db.domain.findFirst({
        where: { id: domainId, workspaceId: context.workspace.id },
      })

      if (!domain) {
        throw new ORPCError("FORBIDDEN", { message: "That domain is not in this workspace." })
      }
    }

    const key = generateApiKey()
    const apiKey = await context.db.$transaction(async transaction => {
      // A removal deletes the keys its member created, so it must not miss one made right now.
      await lockMembership(transaction, context.workspace.id, context.user.id, "admin")

      return transaction.apiKey.create({
        data: {
          workspaceId: context.workspace.id,
          domainId,
          createdById: context.user.id,
          name,
          scopes: [...new Set(scopes)],
          hashedKey: hashApiKey(key),
        },
        select: apiKeyFields,
      })
    })

    context.analytics.track({
      event: "api_key_created",
      userId: context.user.id,
      properties: { workspaceId: context.workspace.id, domainLimited: domainId !== undefined },
    })

    // The only time the key leaves the server. The database holds its hash.
    return { ...apiKey, key }
  })

const revoke = authedProcedure
  .input(workspaceInput.extend({ apiKeyId: z.uuid() }))
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    const { count } = await context.db.apiKey.deleteMany({
      where: { id: input.apiKeyId, workspaceId: context.workspace.id },
    })

    if (count === 0) {
      throw new ORPCError("NOT_FOUND", { message: "That API key does not exist." })
    }
  })

export const apiKeysRouter = { list, create, revoke }
