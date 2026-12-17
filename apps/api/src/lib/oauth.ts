import { AsyncLocalStorage } from "node:async_hooks"
import { cimd } from "@better-auth/cimd"
import { fetchClientMetadataResource } from "@better-auth/cimd/node"
import { oauthProvider, oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider"
import type { PrismaClient } from "@slype/database/client"
import { bearerChallenge, resourceMetadata } from "@underpin/mcp/oauth"
import { jwt } from "better-auth/plugins"
import { errors, importJWK, jwtVerify } from "jose"
import type { Auth } from "./auth"

const METADATA = "/.well-known/oauth-protected-resource/mcp"
const AUTH_METADATA = "/.well-known/oauth-authorization-server/api/auth"
const ISSUER_METADATA = "/api/auth/.well-known/oauth-authorization-server"
const CONNECT = "/oauth/connect"
const scopes = ["read", "offline_access"]

// Better Auth asks for the reference twice during consent. Keep a choice local to that
// one call, even when two tabs connect the same client in the same browser session.
export const approval = new AsyncLocalStorage<string>()

export function createOAuth(baseURL: string) {
  const origin = new URL(baseURL).origin
  const issuer = `${origin}/api/auth`
  const resource = `${origin}/mcp`
  const resources = [resource]

  return {
    issuer,
    resource,
    challenge: bearerChallenge({ metadataUrl: origin + METADATA, scope: "read" }),
    plugins: [
      jwt({ jwt: { issuer }, disableSettingJwtHeader: true }),
      oauthProvider({
        resources,
        clientRegistrationDefaultResources: resources,
        loginPage: CONNECT,
        consentPage: CONNECT,
        scopes,
        grantTypes: ["authorization_code", "refresh_token"],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultScopes: scopes,
        clientRegistrationAllowedScopes: scopes,
        rateLimit: { register: { window: 3600, max: 20 } },
        postLogin: {
          page: CONNECT,
          shouldRedirect: async () => !approval.getStore(),
          consentReferenceId: async () => approval.getStore(),
        },
        customAccessTokenClaims: ({ referenceId }) => ({ grant_id: referenceId }),
      }),
      cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
    ] as const,
  }
}

const AUTHORIZE = "/api/auth/oauth2/authorize"
const publicEndpoints = new Set([
  AUTHORIZE,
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
    const url = new URL(request.url)
    const path = url.pathname
    if (path === METADATA) {
      return resourceMetadata({ resource, issuer, scopes: ["read"] })
    }
    if (path === AUTH_METADATA || path === ISSUER_METADATA) {
      const response = await metadata(request)
      if (!response.ok) {
        return response
      }
      const document = (await response.json()) as Record<string, unknown>
      // This resource accepts bearer tokens only.
      delete document.dpop_signing_alg_values_supported
      return Response.json(document)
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

    if (path === AUTHORIZE && request.method === "GET" && !url.searchParams.has("resource")) {
      url.searchParams.set("resource", resource)
      return auth.handler(new Request(url, request))
    }
    return auth.handler(request)
  }
}

export async function findOAuthCredential(db: PrismaClient, auth: Auth, token: string) {
  try {
    return await verifyCredential(db, auth, token)
  } catch (error) {
    if (error instanceof errors.JOSEError) {
      return null
    }
    throw error
  }
}

async function verifyCredential(db: PrismaClient, auth: Auth, token: string) {
  const { payload } = await jwtVerify(
    token,
    async ({ kid }) => {
      if (typeof kid !== "string") {
        throw new errors.JWKSNoMatchingKey()
      }
      const signingKey = await db.jwks.findUnique({
        where: { id: kid },
        select: { publicKey: true },
      })
      if (!signingKey) {
        throw new errors.JWKSNoMatchingKey()
      }
      return importJWK(JSON.parse(signingKey.publicKey), "EdDSA")
    },
    {
      issuer: auth.oauth.issuer,
      audience: auth.oauth.resource,
      algorithms: ["EdDSA"],
      requiredClaims: ["exp", "sub", "azp", "grant_id"],
    },
  )

  if (
    payload.cnf ||
    typeof payload.scope !== "string" ||
    !payload.scope.split(" ").includes("read") ||
    typeof payload.grant_id !== "string" ||
    typeof payload.azp !== "string" ||
    typeof payload.sub !== "string"
  ) {
    return null
  }

  return db.credential.findUnique({
    where: {
      id: payload.grant_id,
      ownerId: payload.sub,
      oauthClientId: payload.azp,
      oauthClient: { disabled: false },
    },
  })
}
