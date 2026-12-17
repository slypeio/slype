import { AsyncLocalStorage } from "node:async_hooks"
import { cimd } from "@better-auth/cimd"
import { fetchClientMetadataResource } from "@better-auth/cimd/node"
import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider"
import type { PrismaClient } from "@slype/database/client"
import { createTokenVerifier, mcpOAuthProvider } from "@underpin/mcp/better-auth"
import {
  bearerChallenge,
  bearerMetadata,
  resourceMetadata,
  withDefaultResource,
} from "@underpin/mcp/oauth"
import { jwt } from "better-auth/plugins"
import type { Auth } from "./auth"

const METADATA = "/.well-known/oauth-protected-resource/mcp"
const AUTH_METADATA = "/.well-known/oauth-authorization-server/api/auth"
const ISSUER_METADATA = "/api/auth/.well-known/oauth-authorization-server"
const CONNECT = "/oauth/connect"

// Better Auth asks for the reference twice during consent. Keep a choice local to that
// one call, even when two tabs connect the same client in the same browser session.
export const approval = new AsyncLocalStorage<string>()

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

const publicEndpoints = new Set([
  "/api/auth/oauth2/authorize",
  "/api/auth/oauth2/token",
  "/api/auth/oauth2/register",
  "/api/auth/oauth2/revoke",
  "/api/auth/oauth2/introspect",
])

export const discoveryPaths = [AUTH_METADATA, METADATA]
export const corsPaths = new Set([
  ...discoveryPaths,
  ISSUER_METADATA,
  "/api/auth/jwks",
  "/api/auth/oauth2/token",
  "/api/auth/oauth2/register",
  "/api/auth/oauth2/revoke",
])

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
      (path.startsWith("/api/auth/oauth2/") && !publicEndpoints.has(path))
    ) {
      return new Response(null, { status: 404 })
    }

    return auth.handler(withDefaultResource(request, resource))
  }
}
