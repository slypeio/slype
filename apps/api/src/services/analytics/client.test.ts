import { describe, expect, it, mock } from "bun:test"
import { createAnalytics, findHighseatCredentials } from "./client"
import type { EventName, EventProperties } from "./events"

const credentials = { site: "site_slype_test", secret: "hs_secret_test" }

// One sample of every event. The type makes a new event fail to compile until it is added here.
const SAMPLES: { [Name in EventName]: EventProperties[Name] } = {
  signup: { invite: true },
  workspace_created: { workspaceId: "ws_1", source: "dashboard" },
  invite_created: { workspaceId: "ws_1", role: "member" },
  invite_accepted: { workspaceId: "ws_1", role: "member" },
  domain_added: { workspaceId: "ws_1", domainId: "dom_1" },
  domain_verified: { workspaceId: "ws_1", domainId: "dom_1", by: "check" },
  link_created: { workspaceId: "ws_1", source: "api", count: 1 },
  api_key_created: { workspaceId: "ws_1", domainLimited: false },
  import_previewed: { workspaceId: "ws_1" },
  import_started: { workspaceId: "ws_1" },
  import_completed: { workspaceId: "ws_1", links: 3, domains: 1 },
}

// Property names that would carry a person or a destination into Highseat.
const PERSONAL_KEY = /email|name|url|host|destination|slug|ip|agent|token|key$/i

function createLogger() {
  return {
    debug: mock((..._args: unknown[]) => {}),
    warn: mock((..._args: unknown[]) => {}),
    error: mock((..._args: unknown[]) => {}),
  }
}

function createClient(overrides: Partial<Parameters<typeof createAnalytics>[0]> = {}) {
  const logger = createLogger()
  const fetch = mock(async (_url: string, _init: RequestInit) =>
    Response.json({ ok: true, accepted: 1, rejected: 0, rejections: [], dropped: [] }),
  )
  const findWorkspaceOwnerId = mock(async (_workspaceId: string) => "user_owner")

  const analytics = createAnalytics({
    credentials,
    hostname: "app.slype.example",
    findWorkspaceOwnerId,
    fetch: fetch as unknown as typeof globalThis.fetch,
    logger,
    ...overrides,
  })

  return { analytics, fetch, findWorkspaceOwnerId, logger }
}

/** Lets the owner lookup finish, then sends what is queued. */
async function flush(analytics: ReturnType<typeof createClient>["analytics"]) {
  await Bun.sleep(0)
  await analytics.close(1000)
}

function readEvents(fetch: ReturnType<typeof createClient>["fetch"]) {
  const body = fetch.mock.calls[0]?.[1].body

  return JSON.parse(typeof body === "string" ? body : "[]") as Record<string, unknown>[]
}

describe("createAnalytics", () => {
  it("sends an event to Highseat with the site secret", async () => {
    const { analytics, fetch } = createClient()

    analytics.track({
      event: "link_created",
      userId: "user_1",
      properties: { workspaceId: "ws_1", source: "dashboard", count: 1 },
    })
    await flush(analytics)

    const [url, init] = fetch.mock.calls[0] ?? []

    expect(url).toBe("https://cdn.highseat.com/api/event")
    expect(init?.headers).toMatchObject({
      "x-site-id": "site_slype_test",
      "x-hs-secret": "hs_secret_test",
    })
    expect(readEvents(fetch)).toEqual([
      expect.objectContaining({
        event_name: "link_created",
        hostname: "app.slype.example",
        user_id: "user_1",
        properties: { workspaceId: "ws_1", source: "dashboard", count: "1" },
      }),
    ])
  })

  it("sends no visitor, so a request's IP never leaves the server", async () => {
    const { analytics, fetch } = createClient()

    analytics.track({ event: "signup", userId: "user_1", properties: { invite: false } })
    await flush(analytics)

    const [event] = readEvents(fetch)

    expect(event).not.toHaveProperty("ip")
    expect(event).not.toHaveProperty("user_agent")
  })

  it("names the site for the dashboard only while tracking is on", () => {
    expect(createClient().analytics.site).toBe("site_slype_test")
    expect(createClient({ credentials: null }).analytics.site).toBeNull()
  })

  it("files an event with no user against the workspace owner", async () => {
    const { analytics, fetch, findWorkspaceOwnerId } = createClient()

    analytics.track({ event: "domain_verified", properties: SAMPLES.domain_verified })
    await flush(analytics)

    expect(findWorkspaceOwnerId).toHaveBeenCalledWith("ws_1")
    expect(readEvents(fetch)[0]).toMatchObject({ user_id: "user_owner" })
  })

  it("drops an event no user can be found for", async () => {
    const { analytics, fetch, logger } = createClient({ findWorkspaceOwnerId: async () => null })

    analytics.track({ event: "domain_verified", properties: SAMPLES.domain_verified })
    await flush(analytics)

    expect(fetch).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith("An analytics event has no user", {
      event: "domain_verified",
    })
  })

  it("logs instead of sending without credentials", async () => {
    const { analytics, fetch, logger } = createClient({ credentials: null })

    analytics.track({ event: "signup", userId: "user_1", properties: { invite: true } })
    await flush(analytics)

    expect(fetch).not.toHaveBeenCalled()
    expect(logger.debug).toHaveBeenCalledWith("track (analytics off)", {
      event: "signup",
      invite: true,
    })
  })

  it("turns tracking off for a secret that is not a site secret, instead of throwing", () => {
    const { analytics, logger } = createClient({
      credentials: { site: "site_slype_test", secret: "not-a-secret" },
    })

    expect(analytics.site).toBeNull()
    expect(logger.warn).toHaveBeenCalled()
  })

  it("logs an event Highseat refused, and never throws", async () => {
    const { analytics, logger } = createClient({
      fetch: (async () =>
        Response.json({ error: "Unknown site." }, { status: 401 })) as unknown as typeof fetch,
    })

    analytics.track({ event: "signup", userId: "user_1", properties: { invite: false } })
    await flush(analytics)

    expect(logger.warn).toHaveBeenCalledWith(
      "Highseat did not store events",
      expect.objectContaining({ type: "failed", status: 401 }),
    )
  })

  it("logs a failed owner lookup, and never throws", async () => {
    const { analytics, logger } = createClient({
      findWorkspaceOwnerId: async () => {
        throw new Error("database down")
      },
    })

    analytics.track({ event: "domain_verified", properties: SAMPLES.domain_verified })
    await flush(analytics)

    expect(logger.error).toHaveBeenCalledWith(
      "An analytics event failed",
      expect.objectContaining({ event: "domain_verified" }),
    )
  })
})

describe("events", () => {
  it.each(Object.entries(SAMPLES))("keeps personal data out of %s", (_event, properties) => {
    for (const key of Object.keys(properties)) {
      expect(key).not.toMatch(PERSONAL_KEY)
    }
  })
})

describe("findHighseatCredentials", () => {
  const settings = { HIGHSEAT_SITE: "site_slype", HIGHSEAT_SECRET: "hs_secret_slype" }

  it("returns both values in production", () => {
    expect(findHighseatCredentials({ NODE_ENV: "production", ...settings })).toEqual({
      site: "site_slype",
      secret: "hs_secret_slype",
    })
  })

  it("turns tracking off outside production", () => {
    expect(findHighseatCredentials({ NODE_ENV: "development", ...settings })).toBeNull()
  })

  it("turns tracking off when either value is unset", () => {
    expect(findHighseatCredentials({ NODE_ENV: "production" })).toBeNull()
    expect(
      findHighseatCredentials({ NODE_ENV: "production", HIGHSEAT_SITE: "site_slype" }),
    ).toBeNull()
    expect(
      findHighseatCredentials({ NODE_ENV: "production", HIGHSEAT_SECRET: "hs_secret_slype" }),
    ).toBeNull()
  })
})
