import { ORPCError } from "@orpc/server"
import { API_KEY_SCOPES } from "@slype/core/api-keys"
import { createTextSchema } from "@slype/core/links"
import { z } from "zod"
import { generateApiKey } from "../../lib/api-keys"
import { addWorkspaceGrant } from "../grants"
import { authedProcedure, requireRole, workspaceInput } from "../procedures"

// These procedures take a session only, so a leaked key can never create a wider one.

const keyFields = {
  id: true,
  name: true,
  createdAt: true,
  owner: { select: { name: true } },
} as const

const list = authedProcedure
  .input(workspaceInput)
  .use(requireRole("admin"))
  .handler(async ({ context }) => {
    const grants = await context.db.workspaceGrant.findMany({
      where: { workspaceId: context.workspace.id, credential: { apiKey: { isNot: null } } },
      select: { scopes: true, domainId: true, credential: { select: keyFields } },
      orderBy: { credentialId: "desc" },
    })

    return grants.map(({ credential: { owner, ...key }, ...grant }) => ({
      ...key,
      ...grant,
      createdBy: owner,
    }))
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

    const { key, hashedKey } = generateApiKey()
    const apiKey = await context.db.$transaction(async transaction => {
      const { owner, ...credential } = await transaction.credential.create({
        data: {
          ownerId: context.user.id,
          name,
          apiKey: { create: { hashedKey } },
        },
        select: keyFields,
      })
      const grant = await addWorkspaceGrant(transaction, {
        userId: context.user.id,
        credentialId: credential.id,
        workspaceId: context.workspace.id,
        domainId,
        scopes,
      })

      return { ...credential, ...grant, createdBy: owner }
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
    const { count } = await context.db.workspaceGrant.deleteMany({
      where: {
        credentialId: input.apiKeyId,
        workspaceId: context.workspace.id,
        credential: { apiKey: { isNot: null } },
      },
    })

    if (count === 0) {
      throw new ORPCError("NOT_FOUND", { message: "That API key does not exist." })
    }
  })

export const apiKeysRouter = { list, create, revoke }
