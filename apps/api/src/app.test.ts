import { describe, expect, it } from "bun:test"
import { createClient } from "@slype/database/client"
import { createPostgresLinkLookup } from "@slype/redirect/postgres"
import { createApp } from "./app"
import { createAuth } from "./lib/auth"
import { createTestAnalytics } from "./services/analytics/test-analytics"
import { caddyDomainSetup } from "./services/domains/caddy-setup"
import { createDnsResolver } from "./services/domains/dns"
import { createFaviconService } from "./services/favicons"

// None of these tests reach the database, so they run on a machine with no Postgres.
const db = createClient("postgresql://localhost/unused")
const auth = createAuth({
  db,
  secret: "test-secret-that-is-long-enough-to-pass",
  baseURL: "http://localhost:6773",
})
const app = createApp({
  db,
  auth,
  linkLookup: createPostgresLinkLookup(db),
  domains: {
    resolver: createDnsResolver(),
    setup: caddyDomainSetup,
    invalidateDomain() {},
    dashboardHostname: "localhost",
  },
  dubFetch: async () => new Response(null, { status: 500 }),
  analytics: createTestAnalytics().analytics,
  favicons: createFaviconService(),
})

describe("GET /api/health", () => {
  it("answers 200 with an ok status", async () => {
    const response = await app.request("/api/health")

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: "ok" })
  })
})

describe("unknown routes", () => {
  it("answers 404", async () => {
    const response = await app.request("/api/missing")

    expect(response.status).toBe(404)
  })

  it("answers 404 for an unknown procedure", async () => {
    const response = await app.request("/api/rpc/missing", {
      method: "POST",
      headers: { "x-csrf-token": "orpc" },
    })

    expect(response.status).toBe(404)
  })
})

describe("POST /api/rpc/config/get", () => {
  async function readConfig(highseatSite: string | null) {
    const configApp = createApp({
      db,
      auth,
      linkLookup: createPostgresLinkLookup(db),
      domains: {
        resolver: createDnsResolver(),
        setup: caddyDomainSetup,
        invalidateDomain() {},
        dashboardHostname: "localhost",
      },
      dubFetch: async () => new Response(null, { status: 500 }),
      analytics: createTestAnalytics(highseatSite).analytics,
      favicons: createFaviconService(),
    })
    const response = await configApp.request("/api/rpc/config/get", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": "orpc" },
      body: JSON.stringify({ json: null, meta: [] }),
    })

    return { status: response.status, body: (await response.json()) as { json: unknown } }
  }

  it("names no Highseat site while tracking is off, so the dashboard loads no tracker", async () => {
    expect(await readConfig(null)).toEqual({ status: 200, body: { json: { highseatSite: null } } })
  })

  it("names the site to a signed-out visitor while tracking is on", async () => {
    const { body } = await readConfig("site_slype_test")

    expect(body.json).toEqual({ highseatSite: "site_slype_test" })
  })
})
