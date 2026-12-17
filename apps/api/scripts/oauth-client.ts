import { strict as assert } from "node:assert"
import {
  auth,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
} from "@modelcontextprotocol/client"

type Client = Awaited<ReturnType<OAuthClientProvider["clientInformation"]>>
type Tokens = Awaited<ReturnType<OAuthClientProvider["tokens"]>>

/** Use the SDK for discovery, registration, proof of key possession and code exchange. */
export async function startConnection(
  origin: string,
  send: (path: string, init?: RequestInit) => Promise<Response>,
  registration?: Client,
) {
  let client: Client = registration
  let tokens: Tokens
  let discovery: OAuthDiscoveryState | undefined
  let verifier = ""
  let authorize = ""
  const state = crypto.randomUUID()
  const redirectUrl = "http://127.0.0.1:4141/callback"
  const provider: OAuthClientProvider = {
    redirectUrl,
    clientMetadata: {
      client_name: "Traffic reports",
      redirect_uris: [redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    state: () => state,
    discoveryState: () => discovery,
    saveDiscoveryState(value) {
      discovery = value
    },
    clientInformation: () => client,
    saveClientInformation(value) {
      client = value
    },
    tokens: () => tokens,
    saveTokens(value) {
      tokens = value
    },
    redirectToAuthorization(url) {
      authorize = url.toString()
    },
    saveCodeVerifier(value) {
      verifier = value
    },
    codeVerifier: () => verifier,
  }
  const options = {
    serverUrl: `${origin}/mcp`,
    scope: "read offline_access",
    fetchFn: async (url: string | URL, init?: RequestInit) => {
      const target = new URL(url)
      assert.equal(target.origin, origin)
      return send(target.pathname + target.search, init)
    },
  }
  assert.equal(await auth(provider, options), "REDIRECT")
  const target = new URL(authorize)
  assert.equal(target.origin, origin)
  assert.equal(target.pathname, "/api/auth/oauth2/authorize")

  async function finish(redirect: string) {
    const callback = new URL(redirect)
    assert.equal(callback.origin + callback.pathname, redirectUrl)
    assert.equal(callback.searchParams.get("state"), state)
    const authorizationCode = callback.searchParams.get("code")
    assert.ok(authorizationCode)
    const iss = callback.searchParams.get("iss") ?? undefined
    assert.equal(await auth(provider, { ...options, authorizationCode, iss }), "AUTHORIZED")
    assert.ok(tokens?.access_token)
    return tokens
  }

  return { target, finish, registration: client }
}
