/** The path self-hosted installs post their weekly update check to. */
export const UPDATE_CHECK_PATH = "/api/update-check"

const LATEST_RELEASE_URL = "https://github.com/slypeio/slype/releases/latest"
const RELEASE_TAG = /\/releases\/tag\/v(\d+\.\d+\.\d+)$/
const RELEASE_TTL_MS = 60 * 60 * 1000
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/

interface Check {
  installId: string
  version: string
}

/** The part of a Durable Object's SQLite storage the counter uses. */
interface SqlStorage {
  exec(query: string, ...bindings: (string | number | null)[]): { toArray(): unknown[] }
}

interface UpdateCheckState {
  storage: { sql: SqlStorage }
}

/** The part of the `UPDATE_CHECKS` Durable Object binding the route uses. */
export interface UpdateCheckEnv {
  UPDATE_CHECKS: {
    idFromName(name: string): unknown
    get(id: unknown): { fetch(request: Request): Promise<Response> }
  }
}

function parseCheck(body: unknown): Check | undefined {
  if (typeof body !== "object" || body === null) {
    return undefined
  }

  const { installId, version } = body as Record<string, unknown>

  if (typeof installId !== "string" || !UUID.test(installId)) {
    return undefined
  }

  if (typeof version !== "string" || !VERSION.test(version)) {
    return undefined
  }

  return { installId: installId.toLowerCase(), version }
}

/** The version of the newest GitHub release, read from where `releases/latest` redirects. */
async function findLatestReleaseVersion() {
  const response = await fetch(LATEST_RELEASE_URL, {
    method: "HEAD",
    redirect: "manual",
    headers: { "user-agent": "slype.io update check" },
  })

  return response.headers.get("location")?.match(RELEASE_TAG)?.[1]
}

/**
 * Answers an install's update check with the newest release, and hands the check to the one
 * `UpdateChecks` object, which counts installs. The object gets a new request with only the
 * install id and version, so the caller's address and headers never reach storage.
 */
export async function handleUpdateCheck(request: Request, env: UpdateCheckEnv) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { allow: "POST" } })
  }

  const check = parseCheck(await request.json().catch(() => undefined))

  if (!check) {
    return Response.json(
      { error: "Send a JSON body with an installId UUID and a version such as 0.1.0." },
      { status: 400 },
    )
  }

  const counter = env.UPDATE_CHECKS.get(env.UPDATE_CHECKS.idFromName("installs"))

  return counter.fetch(
    new Request("https://update-checks.internal/", { method: "POST", body: JSON.stringify(check) }),
  )
}

/**
 * A Durable Object with SQLite storage that keeps one row per install: its id, the version it
 * last reported and the days it was first and last seen. The installs that checked in during the
 * last 8 days, a day more than the weekly check, are the active ones:
 *
 *   SELECT version, count(*) FROM install WHERE last_seen >= date('now', '-8 days') GROUP BY version
 *
 * It also caches the newest release for an hour, so GitHub sees at most one request an hour.
 */
export class UpdateChecks {
  readonly #sql: SqlStorage

  constructor(state: UpdateCheckState) {
    this.#sql = state.storage.sql
    this.#sql.exec(
      "CREATE TABLE IF NOT EXISTS install (id TEXT PRIMARY KEY, version TEXT NOT NULL, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL)",
    )
    this.#sql.exec(
      "CREATE TABLE IF NOT EXISTS latest_release (id INTEGER PRIMARY KEY CHECK (id = 1), version TEXT, fetched_at INTEGER NOT NULL)",
    )
  }

  async fetch(request: Request) {
    const { installId, version } = (await request.json()) as Check
    const today = new Date().toISOString().slice(0, 10)

    this.#sql.exec(
      "INSERT INTO install (id, version, first_seen, last_seen) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET version = excluded.version, last_seen = excluded.last_seen",
      installId,
      version,
      today,
      today,
    )

    return Response.json({ latestVersion: await this.#findLatestVersion() })
  }

  /** The cached release, read again from GitHub once it is an hour old. A failed read keeps it. */
  async #findLatestVersion() {
    const [cached] = this.#sql.exec("SELECT version, fetched_at FROM latest_release").toArray() as {
      version: string | null
      fetched_at: number
    }[]

    if (cached && Date.now() - cached.fetched_at < RELEASE_TTL_MS) {
      return cached.version
    }

    const version =
      (await findLatestReleaseVersion().catch(() => undefined)) ?? cached?.version ?? null

    this.#sql.exec(
      "INSERT OR REPLACE INTO latest_release (id, version, fetched_at) VALUES (1, ?, ?)",
      version,
      Date.now(),
    )

    return version
  }
}
