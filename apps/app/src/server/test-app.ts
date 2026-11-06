import { createTestDatabase } from "@wend/database/test-database"
import { createApp } from "~/server/app"
import { createAuth } from "~/server/auth"
import { createFetch } from "~/server/client-ip"

const BASE_URL = "http://localhost:6773"
const PASSWORD = "correct-horse-battery"

interface TestAppOptions {
  trustedProxies?: string[]
  rateLimitEnabled?: boolean
}

interface SignInFromOptions {
  email: string
  password: string
  headers?: Record<string, string>
}

interface SignUpOptions {
  password?: string
  headers?: Record<string, string>
}

function getCookie(response: Response) {
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(";")[0])
    .join("; ")
}

/** The real app on its own database, driven over HTTP the way a browser drives it. */
export async function createTestApp({
  trustedProxies = [],
  rateLimitEnabled,
}: TestAppOptions = {}) {
  const database = await createTestDatabase()
  const auth = createAuth({
    db: database.db,
    secret: "test-secret-that-is-long-enough-to-pass",
    baseURL: BASE_URL,
    trustedProxies,
    rateLimitEnabled,
  })
  const app = createApp({ db: database.db, auth })
  const serverFetch = createFetch(app, trustedProxies)

  function postAuth(path: string, body: unknown, headers: Record<string, string> = {}) {
    return app.request(`/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL, ...headers },
      body: JSON.stringify(body),
    })
  }

  async function signUp(email: string, { password = PASSWORD, headers }: SignUpOptions = {}) {
    const response = await postAuth(
      "/sign-up/email",
      { name: "Test User", email, password },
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

  return {
    app,
    db: database.db,
    drop: database.drop,
    serverFetch,
    postAuth,
    signUp,
    signIn,
    signInFrom,
    call,
  }
}
