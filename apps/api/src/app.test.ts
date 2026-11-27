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
const services = {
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
}
const app = createApp(services)

describe("GET /api/health", () => {
  it("answers 200 with an ok status", async () => {
    const response = await app.request("/api/health")

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: "ok" })
  })

  it("reports the revision the image was built from", async () => {
    const response = await createApp({ ...services, revision: "abc123" }).request("/api/health")

    expect(await response.json()).toEqual({ status: "ok", revision: "abc123" })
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

describe("POST /api/rpc/instance/get", () => {
  async function readInstance(highseatSite: string | null) {
    const instanceApp = createApp({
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
    const response = await instanceApp.request("/api/rpc/instance/get", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": "orpc" },
      body: JSON.stringify({ json: null, meta: [] }),
    })

    return { status: response.status, body: (await response.json()) as { json: unknown } }
  }

  it("names no Highseat site while tracking is off, so the dashboard loads no tracker", async () => {
    const { status, body } = await readInstance(null)

    expect(status).toBe(200)
    expect(body.json).toMatchObject({ highseatSite: null })
  })

  it("names the site to a signed-out visitor while tracking is on", async () => {
    const { body } = await readInstance("site_slype_test")

    expect(body.json).toMatchObject({ highseatSite: "site_slype_test" })
  })
})
