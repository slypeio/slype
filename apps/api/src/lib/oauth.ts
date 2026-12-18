import { AsyncLocalStorage } from "node:async_hooks"
import { cimd } from "@better-auth/cimd"
import { fetchClientMetadataResource } from "@better-auth/cimd/node"
import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider"
import type { OauthRefreshTokenModel, PrismaClient } from "@slype/database/client"
import { createTokenVerifier, mcpOAuthProvider } from "@underpin/mcp/better-auth"
import {
  bearerChallenge,
  bearerMetadata,
  resourceMetadata,
  withDefaultResource,
} from "@underpin/mcp/oauth"
import type { DBAdapter } from "better-auth"
import { createAuthMiddleware, getSessionFromCtx } from "better-auth/api"
import { jwt } from "better-auth/plugins"
import type { Auth } from "./auth"

const METADATA = "/.well-known/oauth-protected-resource/mcp"
const AUTH_METADATA = "/.well-known/oauth-authorization-server/api/auth"
const ISSUER_METADATA = "/api/auth/.well-known/oauth-authorization-server"
const JWKS = "/api/auth/jwks"
const CONNECT = "/oauth/connect"

// Both reference lookups during consent must see this tab's approval, even with concurrent tabs.
export const approval = new AsyncLocalStorage<string>()

// Better Auth targets the whole account and client on replay. Keep the token lookup local to this request.
function scopeTokenDeletes(adapter: DBAdapter, db: PrismaClient) {
  let grantId: string | null | undefined
  return {
    async findOne<T>(input: Parameters<DBAdapter["findOne"]>[0]) {
      const byToken = input.where.some(rule => rule.field === "token")
      if (input.model !== "oauthRefreshToken" || !byToken) {
        return adapter.findOne<T>(input)
      }
      const token = await adapter.findOne<T & OauthRefreshTokenModel>(input)
      grantId = token?.referenceId
      return token
    },
    async deleteMany({ model, where }) {
      // Better Auth deletes by refresh ID only after validating the client and revoking the token.
      const refreshId = where.find(rule => rule.field === "refreshId")?.value
      if (model === "oauthAccessToken" && grantId && typeof refreshId === "string") {
        const revoked = { id: refreshId, revoked: { not: null } }
        const credential = { id: grantId, oauthRefreshTokens: { some: revoked } }
        return (await db.credential.deleteMany({ where: credential })).count
      }
      const ownerId = where.find(({ field }) => field === "userId")?.value
      const oauthClientId = where.find(({ field }) => field === "clientId")?.value
      const isToken = model === "oauthAccessToken" || model === "oauthRefreshToken"
      if (!isToken || typeof ownerId !== "string" || typeof oauthClientId !== "string") {
        return adapter.deleteMany({ model, where })
      }
      if (!grantId) {
        throw new Error("Missing OAuth token family.")
      }
      if (model === "oauthAccessToken") {
        const grant = { field: "referenceId", value: grantId }
        return adapter.deleteMany({ model, where: [...where, grant] })
      }
      // Deleting the credential also blocks signed tokens and concurrent rotations.
      const credential = { id: grantId, ownerId, oauthClientId }
      return (await db.credential.deleteMany({ where: credential })).count
    },
  } satisfies Pick<DBAdapter, "findOne" | "deleteMany">
}

export function createOAuth(baseURL: string, db: PrismaClient) {
  const origin = new URL(baseURL).origin
  const issuer = `${origin}/api/auth`
  const resource = `${origin}/mcp`
  const resources = [resource]
  const verify = createTokenVerifier({
    issuer,
    resources,
    findKey: async id =>
      db.jwks.findUnique({ where: { id }, select: { publicKey: true, alg: true } }),
  })

  return {
    issuer,
    resource,
    challenge: bearerChallenge({ metadataUrl: origin + METADATA, scope: "read" }),
    async findCredential(token: string) {
      const claims = await verify(token)
      if (!claims?.subject) {
        return null
      }
      return db.credential.findUnique({
        where: {
          id: claims.grantId,
          ownerId: claims.subject,
          oauthClientId: claims.clientId,
          oauthClient: { disabled: false },
        },
      })
    },
    before: createAuthMiddleware(async context => {
      if (context.path === "/oauth2/token" || context.path === "/oauth2/revoke") {
        const adapter = scopeTokenDeletes(context.context.adapter, db)
        return { context: { context: { adapter } } }
      }
      if (context.path !== "/oauth2/authorize") {
        return
      }
      const source = context.method === "POST" ? "body" : "query"
      const params = context[source]
      const prompts = typeof params?.prompt === "string" ? params.prompt.trim().split(/\s+/) : []
      if (prompts.includes("create") || prompts.includes("select_account")) {
        const error = { error: "invalid_request", error_description: "Unsupported prompt." }
        return Response.json(error, { status: 400 })
      }

      // Better Auth clears max_age after a fresh login only when it signed a login prompt.
      const canAddLogin = !prompts.includes("none") && !prompts.includes("login")
      if (params?.max_age !== undefined && canAddLogin) {
        const current = await getSessionFromCtx(context, { disableRefresh: true })
        const limit = Number(params.max_age) * 1000
        if (!current || limit === 0 || Date.now() - current.session.createdAt.getTime() > limit) {
          return { context: { [source]: { prompt: [...prompts, "login"].join(" ") } } }
        }
      }
    }),
    plugins: [
      jwt({ jwt: { issuer }, disableSettingJwtHeader: true }),
      mcpOAuthProvider({
        resources,
        loginPage: CONNECT,
        postLogin: {
          page: CONNECT,
          shouldRedirect: async () => !approval.getStore(),
          consentReferenceId: async () => approval.getStore(),
        },
      }),
      cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    ] as const,
  }
}

const OAUTH = "/api/auth/oauth2/"
const exchanges = ["token", "register", "revoke"].map(name => `${OAUTH}${name}`)
const publicEndpoints = new Set([...exchanges, `${OAUTH}authorize`, `${OAUTH}introspect`])
export const discoveryPaths = [AUTH_METADATA, METADATA]
export const corsPaths = new Set([...discoveryPaths, ...exchanges, ISSUER_METADATA, JWKS])

export function createAuthHandler(auth: Auth) {
  const metadata = oauthProviderAuthServerMetadata(auth)
  const { issuer, resource } = auth.oauth

  return async (request: Request) => {
    const path = new URL(request.url).pathname
    if (path === METADATA) {
      return resourceMetadata({ resource, issuer, scopes: ["read"] })
    }
    if (path === AUTH_METADATA || path === ISSUER_METADATA) {
      return bearerMetadata(await metadata(request))
    }

    // Consent goes through the dashboard's signed-in workspace picker. Management
    // endpoints and session JWTs have no public use.
    if (
      path.startsWith("/api/auth/admin/") ||
      path.startsWith("/api/auth/.well-known/") ||
      path === "/api/auth/token" ||
      (path.startsWith(OAUTH) && !publicEndpoints.has(path))
    ) {
      return new Response(null, { status: 404 })
    }

    return auth.handler(withDefaultResource(request, resource))
  }
}
