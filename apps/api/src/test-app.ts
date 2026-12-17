import { strict as assert } from "node:assert"
import { API_KEY_SCOPES } from "@slype/core/api-keys"
import { createTestDatabase, type MigrationFixture } from "@slype/database/test-database"
import { createRedirectHandler, type DomainSetup } from "@slype/redirect"
import { callMcp } from "@underpin/mcp/testing"
import { createApp } from "./app"
import { createAuth } from "./lib/auth"
import { createFetch } from "./lib/client-ip"
import { createBackgroundTasks } from "./lib/shutdown"
import type { SignUpMode } from "./lib/sign-up"
import { createTestAnalytics } from "./services/analytics/test-analytics"
import { createLinkLookup } from "./services/cloudflare/kv-domain-sync"
import { caddyDomainSetup } from "./services/domains/caddy-setup"
import type { DomainServices } from "./services/domains/verification"
import { createFaviconService } from "./services/favicons"
import { createFakeDub } from "./services/importers/dub/test-dub"

const BASE_URL = "http://localhost:6773"
const PASSWORD = "correct-horse-battery"

export const TEST_AUTH_SECRET = "test-secret-that-is-long-enough-to-pass"

interface TestAppOptions {
  migrationFixture?: MigrationFixture
  signUpMode?: SignUpMode
  trustedProxies?: string[]
  rateLimitEnabled?: boolean
  // Caddy unless a test needs a TLS server that reports state, as Cloudflare does.
  domainSetup?: DomainSetup
  edgeSecret?: string // Serves `/api/edge/*`, as the cloud version does.
  kvDomainSync?: boolean // Queues domain changes in `Outbox`, as the cloud version does.
  highseatSite?: string | null
}

interface SignInFromOptions {
  email: string
  password: string
  headers?: Record<string, string>
}

interface SignUpOptions {
  password?: string
  inviteToken?: string
  headers?: Record<string, string>
}

interface RestOptions {
  key?: string
  cookie?: string
  body?: unknown
}

/** A DNS server held in memory. A name with no entry has no record, and `failure` breaks every lookup. */
function createFakeDns() {
  const records = new Map<string, string[]>()
  const state = { failure: undefined as string | undefined }

  async function resolveTxt(name: string) {
    if (state.failure) {
      throw Object.assign(new Error(`queryTxt ${state.failure}`), { code: state.failure })
    }

    const values = records.get(name)

    if (!values) {
      throw Object.assign(new Error("queryTxt ENOTFOUND"), { code: "ENOTFOUND" })
    }

    return values.map(value => [value])
  }

  return { records, state, resolveTxt }
}

function getCookie(response: Response) {
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(";")[0])
    .join("; ")
}

/** The real app on its own database, driven over HTTP the way a browser drives it. */
export async function createTestApp({
  migrationFixture,
  signUpMode,
  trustedProxies = [],
  rateLimitEnabled,
  domainSetup = caddyDomainSetup,
  edgeSecret,
  kvDomainSync = false,
  highseatSite = null,
}: TestAppOptions = {}) {
  const database = await createTestDatabase(migrationFixture)
  let sequence = 0
  const tracked = createTestAnalytics(highseatSite)
  const auth = createAuth({
    db: database.db,
    secret: TEST_AUTH_SECRET,
    baseURL: BASE_URL,
    signUpMode,
    rateLimitEnabled,
    analytics: tracked.analytics,
  })
  const dns = createFakeDns()
  const backgroundTasks = createBackgroundTasks()
  const linkLookup = createLinkLookup(database.db, {
    kvDomainSync,
    waitUntil: backgroundTasks.waitUntil,
  })
  const domains: DomainServices = {
    resolver: dns,
    setup: domainSetup,
    invalidateDomain: hostname => linkLookup.invalidateDomain(hostname),
    dashboardHostname: "app.slype.example",
  }
  const dub = createFakeDub()
  const favicons = createFaviconService({
    provider: {
      name: "fake",
      find: async () => ({ body: Uint8Array.of(0, 0, 1, 0, 1), contentType: "image/x-icon" }),
    },
  })
  const app = createApp({
    db: database.db,
    waitUntil: backgroundTasks.waitUntil,
    auth,
    linkLookup,
    domains,
    dubFetch: dub.fetch,
    signUpMode,
    analytics: tracked.analytics,
    favicons,
    edgeSecret,
  })
  const handleRedirect = createRedirectHandler({ linkLookup, clickStorage: { record() {} } })
  const serverFetch = createFetch(app, trustedProxies)

  function postAuth(path: string, body: unknown, headers: Record<string, string> = {}) {
    return app.request(`/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL, ...headers },
      body: JSON.stringify(body),
    })
  }

  async function signUp(
    email: string,
    { password = PASSWORD, inviteToken, headers }: SignUpOptions = {},
  ) {
    const response = await postAuth(
      "/sign-up/email",
      { name: "Test User", email, password, inviteToken },
      headers,
    )

    return { response, cookie: getCookie(response) }
  }

  async function signIn(email: string, password = PASSWORD) {
    const response = await postAuth("/sign-in/email", { email, password })

    return { response, cookie: getCookie(response) }
  }

  /** Signs in through the server entry point, as a connection from `peer`. */
  function signInFrom(peer: string, { email, password, headers }: SignInFromOptions) {
    const request = new Request(`${BASE_URL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL, ...headers },
      body: JSON.stringify({ email, password }),
    })

    return serverFetch(request, { requestIP: () => ({ address: peer }) })
  }

  /** Calls a procedure, such as `workspaces/list`, and returns its HTTP status and payload. */
  async function call<T = Record<string, unknown>>(path: string, input?: unknown, cookie = "") {
    const response = await app.request(`/api/rpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": "orpc", cookie },
      body: JSON.stringify({ json: input, meta: [] }),
    })
    const body = (await response.json()) as { json: T }

    return { status: response.status, body: body.json }
  }

  /** Calls a procedure whose input holds one file at `field`, the way the dashboard sends it. */
  async function callWithFile<T = Record<string, unknown>>(
    path: string,
    input: Record<string, unknown>,
    field: string,
    file: Blob,
    cookie = "",
  ) {
    const form = new FormData()
    // oRPC swaps the file in at `maps`, which must point at a key the JSON already has.
    const json = { ...input, [field]: null }
    form.set("data", JSON.stringify({ json, meta: [], maps: [[field]] }))
    form.set("0", file)

    const response = await app.request(`/api/rpc/${path}`, {
      method: "POST",
      headers: { "x-csrf-token": "orpc", cookie },
      body: form,
    })
    const body = (await response.json()) as { json: T }

    return { status: response.status, body: body.json }
  }

  /** Calls the REST API under `/api/v1`, the way a script with an API key does. */
  async function rest<T = Record<string, unknown>>(
    method: string,
    path: string,
    { key, cookie, body }: RestOptions = {},
  ) {
    const response = await app.request(`/api/v1${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(key && { authorization: `Bearer ${key}` }),
        ...(cookie && { cookie }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()

    return { status: response.status, body: (text ? JSON.parse(text) : undefined) as T }
  }

  async function mcpRequest(request: Request, key: string) {
    request.headers.set("authorization", `Bearer ${key}`)
    return app.request(request)
  }

  async function tool(key: string, name: string, args: Record<string, unknown> = {}) {
    const text = await callMcp(mcpRequest, key, {
      version: "2026-07-28",
      method: "tools/call",
      params: { name, arguments: args },
    })
    const { result, error } = JSON.parse(text)
    if (error) {
      return error.message
    }
    if (name === "getStats" && !result.isError) {
      assert.match(result.content[1].text, /https:\/\/db-ip\.com/)
    }
    const content = result.content[0].text
    return result.isError ? content : JSON.parse(content)
  }

  /** Signs up a new user with a workspace of their own, so every test owns its data. */
  async function createOwner() {
    sequence += 1
    const { cookie } = await signUp(`owner-${sequence}@acme.com`)
    const { body } = await call(
      "workspaces/create",
      { name: "Acme", slug: `acme-${sequence}` },
      cookie,
    )

    return { cookie, workspaceId: String(body.id) }
  }

  function createDomain(workspaceId: string | null, shared = false) {
    sequence += 1

    return database.db.domain.create({
      data: { workspaceId, hostname: `go-${sequence}.acme.com`, shared },
    })
  }

  /** Creates an API key through the real procedure, and returns its plain value. */
  async function createKey(
    { cookie, workspaceId }: { cookie: string; workspaceId: string },
    options: { scopes?: string[]; domainId?: string } = {},
  ) {
    const { scopes = API_KEY_SCOPES, domainId } = options
    const { body } = await call(
      "apiKeys/create",
      { workspaceId, name: "Deploy script", scopes, domainId },
      cookie,
    )

    return String(body.key)
  }

  return {
    app,
    db: database.db,
    linkLookup,
    rest,
    mcpRequest,
    tool,
    createOwner,
    createDomain,
    createKey,
    dns,
    domains,
    dub,
    tracked,
    handleRedirect,
    settleBackgroundTasks: backgroundTasks.settle,
    async drop() {
      await backgroundTasks.settle()
      await database.drop()
    },
    serverFetch,
    postAuth,
    signUp,
    signIn,
    signInFrom,
    call,
    callWithFile,
  }
}
