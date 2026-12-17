import { afterEach, describe, expect, it, mock, spyOn } from "bun:test"
import { createTestTracker } from "highseat/testing"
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
  api_key_created: { workspaceCount: 1, domainLimitedCount: 0 },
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

type AnalyticsOptions = Parameters<typeof createAnalytics>[0]

/** A client on the in-memory tracker, so no test reaches Highseat. */
function createClient(overrides: Partial<AnalyticsOptions> = {}) {
  const logger = createLogger()
  const tracker = createTestTracker()
  const findWorkspaceOwnerId = mock(async (_workspaceId: string) => "user_owner")

  const analytics = createAnalytics({
    credentials,
    hostname: "app.slype.example",
    findWorkspaceOwnerId,
    logger,
    tracker,
    ...overrides,
  })

  return { analytics, tracker, findWorkspaceOwnerId, logger }
}

/** A client on Highseat's real tracker, which sends with the global `fetch`. */
function createRealClient(overrides: Partial<AnalyticsOptions> = {}) {
  const logger = createLogger()
  const analytics = createAnalytics({
    credentials,
    hostname: "app.slype.example",
    findWorkspaceOwnerId: async () => "user_owner",
    logger,
    ...overrides,
  })

  return { analytics, logger }
}

/** Lets the owner lookup finish. */
function settle() {
  return Bun.sleep(0)
}

describe("createAnalytics", () => {
  afterEach(() => {
    mock.restore()
  })

  it("hands an event to the tracker under the user's id, with no visitor", async () => {
    const { analytics, tracker } = createClient()

    analytics.track({
      event: "link_created",
      userId: "user_1",
      properties: { workspaceId: "ws_1", source: "dashboard", count: 1 },
    })
    await settle()

    // No `ip` or `userAgent` in the options, so a request's address never leaves the server.
    expect(tracker.events).toEqual([
      {
        name: "link_created",
        properties: { workspaceId: "ws_1", source: "dashboard", count: 1 },
        options: { userId: "user_1" },
      },
    ])
  })

  it("records tool timing and status without the client identity or results", () => {
    const { analytics, tracker } = createClient()
    analytics.toolTracker?.track("mcp_tool_call", {
      tool: "listLinks",
      status: "ok",
      duration_ms: 12,
      client: "https://private.example",
      client_version: "private",
      client_source: "client_info",
      results: 3,
    })
    expect(tracker.getEvents("mcp_tool_call")[0]?.properties).toEqual({
      tool: "listLinks",
      status: "ok",
      duration_ms: 12,
      client: "unknown",
      client_source: "none",
    })
    expect(createClient({ credentials: null }).analytics.toolTracker).toBeUndefined()
  })

  it("files an event with no user against the workspace owner", async () => {
    const { analytics, tracker, findWorkspaceOwnerId } = createClient()

    analytics.track({ event: "domain_verified", properties: SAMPLES.domain_verified })
    await settle()

    expect(findWorkspaceOwnerId).toHaveBeenCalledWith("ws_1")
    expect(tracker.getEvents("domain_verified")[0]?.options).toEqual({ userId: "user_owner" })
  })

  it("drops an event no user can be found for", async () => {
    const { analytics, tracker, logger } = createClient({
      findWorkspaceOwnerId: async () => null,
    })

    analytics.track({ event: "domain_verified", properties: SAMPLES.domain_verified })
    await settle()

    expect(tracker.events).toEqual([])
    expect(logger.warn).toHaveBeenCalledWith("An analytics event has no user", {
      event: "domain_verified",
    })
  })

  it("logs a failed owner lookup, and never throws", async () => {
    const { analytics, logger } = createClient({
      findWorkspaceOwnerId: async () => {
        throw new Error("database down")
      },
    })

    analytics.track({ event: "domain_verified", properties: SAMPLES.domain_verified })
    await settle()

    expect(logger.error).toHaveBeenCalledWith(
      "An analytics event failed",
      expect.objectContaining({ event: "domain_verified" }),
    )
  })

  it("names the site for the dashboard only while tracking is on", () => {
    expect(createRealClient().analytics.site).toBe("site_slype_test")
    expect(createRealClient({ credentials: null }).analytics.site).toBeNull()
  })

  it("logs instead of sending without credentials, and makes no request", async () => {
    const fetchSpy = spyOn(globalThis, "fetch")
    const { analytics, logger } = createRealClient({ credentials: null })

    analytics.track({ event: "signup", userId: "user_1", properties: { invite: true } })
    await settle()
    await analytics.close(1000)

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(logger.debug).toHaveBeenCalledWith(
      "Highseat event (tracking off)",
      expect.objectContaining({ name: "signup", userId: "user_1", properties: { invite: "true" } }),
    )
  })

  it("turns tracking off for a secret that is not a site secret, instead of throwing", async () => {
    const fetchSpy = spyOn(globalThis, "fetch")
    const { analytics, logger } = createRealClient({
      credentials: { site: "site_slype_test", secret: "not-a-secret" },
    })

    analytics.track({ event: "signup", userId: "user_1", properties: { invite: false } })
    await settle()
    await analytics.close(1000)

    expect(analytics.site).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(
      "Highseat did not store events",
      expect.objectContaining({ type: "invalid" }),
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
