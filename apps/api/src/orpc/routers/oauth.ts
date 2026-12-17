import { verifyOAuthQueryParams } from "@better-auth/oauth-provider"
import { ORPCError } from "@orpc/server"
import { apiKeySchema, APP_SCOPES } from "@slype/core/api-keys"
import { z } from "zod"
import { approval } from "../../lib/oauth"
import { addWorkspaceGrant } from "../grants"
import { authedProcedure, type AuthedContext, requireRole, workspaceInput } from "../procedures"

const request = z.object({ query: z.string().min(1) })
const connection = z.object({ id: z.uuid() })
const fields = { id: true, name: true, createdAt: true } as const
const allowed = new Set<string>(APP_SCOPES)
const grants = apiKeySchema.shape.grants.refine(
  items => items.every(grant => grant.scopes.every(scope => allowed.has(scope))),
  "Connected apps cannot manage domains.",
)

function invalidRequest() {
  return new ORPCError("BAD_REQUEST", {
    message: "This request is invalid or has expired. Start again in the app.",
  })
}

async function getClient({ auth, db, session }: AuthedContext, query: string) {
  const params = new URLSearchParams(query)
  const clientId = params.get("client_id")
  const redirect = params.get("redirect_uri")
  if (!clientId || !redirect || !(await verifyOAuthQueryParams(query, auth.options.secret))) {
    throw invalidRequest()
  }

  const client = await db.oauthClient.findUnique({
    where: { clientId, disabled: false },
    select: { name: true },
  })
  if (!client) {
    throw invalidRequest()
  }
  const url = new URL(redirect)
  // Better Auth requires a session created after the signed request for prompt=login.
  const requiresLogin =
    params.get("prompt")?.split(" ").includes("login") === true &&
    session.createdAt.getTime() < Number(params.get("ba_iat"))
  return {
    clientId,
    name: client.name ?? clientId,
    redirectHost: url.host || url.protocol,
    requiresLogin,
  }
}

const client = authedProcedure
  .input(request)
  .handler(({ context, input }) => getClient(context, input.query))

const decide = authedProcedure
  .input(request.extend({ grants: grants.nullable() }))
  .handler(async ({ context, input }) => {
    const { db, auth, headers, user } = context
    const { clientId, name, requiresLogin } = await getClient(context, input.query)
    function consent(accept: boolean) {
      return auth.api.oauth2Consent({
        headers,
        body: { accept, oauth_query: input.query },
      })
    }

    const selected = input.grants
    if (!selected) {
      const result = await consent(false)
      return { redirect: result.url }
    }

    if (requiresLogin) {
      throw invalidRequest()
    }

    // A new approval must never expand an older token, even for the same client.
    const id = await db.$transaction(async tx => {
      const credential = await tx.credential.create({
        data: { name, ownerId: user.id, oauthClientId: clientId },
        select: { id: true },
      })
      for (const grant of selected) {
        await addWorkspaceGrant(tx, { ...grant, userId: user.id, credentialId: credential.id })
      }
      return credential.id
    })

    try {
      const result = await approval.run(id, () => consent(true))
      if (!new URL(result.url, auth.oauth.issuer).searchParams.has("code")) {
        throw invalidRequest()
      }
      return { redirect: result.url }
    } catch {
      await db.credential.deleteMany({ where: { id } })
      throw invalidRequest()
    }
  })

const personal = authedProcedure.handler(({ context }) =>
  context.db.credential.findMany({
    where: { ownerId: context.user.id, oauthClientId: { not: null } },
    select: {
      ...fields,
      grants: {
        select: { workspaceId: true, scopes: true, domainId: true },
        orderBy: { workspaceId: "asc" },
      },
    },
    orderBy: { id: "desc" },
  }),
)

const list = authedProcedure
  .input(workspaceInput)
  .use(requireRole("admin"))
  .handler(async ({ context }) => {
    const rows = await context.db.workspaceGrant.findMany({
      where: { workspaceId: context.workspace.id, credential: { oauthClientId: { not: null } } },
      select: {
        scopes: true,
        domainId: true,
        credential: { select: { ...fields, owner: { select: { name: true } } } },
      },
      orderBy: { credentialId: "desc" },
    })
    return rows.map(({ credential: { owner, ...app }, ...grant }) => ({
      ...app,
      ...grant,
      createdBy: owner,
    }))
  })

function checkRemoval({ count }: { count: number }) {
  if (!count) {
    throw new ORPCError("NOT_FOUND", { message: "That connection does not exist." })
  }
}

const revokePersonal = authedProcedure
  .input(connection.extend({ workspaceId: z.uuid().optional() }))
  .handler(async ({ context, input }) => {
    const where = { id: input.id, ownerId: context.user.id, oauthClientId: { not: null } }
    checkRemoval(
      input.workspaceId
        ? await context.db.workspaceGrant.deleteMany({
            where: { credential: where, workspaceId: input.workspaceId },
          })
        : await context.db.credential.deleteMany({ where }),
    )
  })

const revoke = authedProcedure
  .input(workspaceInput.extend(connection.shape))
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    checkRemoval(
      await context.db.workspaceGrant.deleteMany({
        where: {
          workspaceId: context.workspace.id,
          credentialId: input.id,
          credential: { oauthClientId: { not: null } },
        },
      }),
    )
  })

export const oauthRouter = { client, decide, personal, list, revokePersonal, revoke }
