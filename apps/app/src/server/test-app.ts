import { createTestDatabase } from "@wend/database/test-database"
import { createApp } from "~/server/app"
import { createAuth } from "~/server/auth"

const BASE_URL = "http://localhost:6773"
const PASSWORD = "correct-horse-battery"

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
export async function createTestApp() {
  const database = await createTestDatabase()
  const auth = createAuth({
    db: database.db,
    secret: "test-secret-that-is-long-enough-to-pass",
    baseURL: BASE_URL,
  })
  const app = createApp({ db: database.db, auth })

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

  return { app, db: database.db, drop: database.drop, postAuth, signUp, signIn, call }
}
