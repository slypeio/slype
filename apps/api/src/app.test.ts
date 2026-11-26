import { describe, expect, it } from "bun:test"
import { createClient } from "@slype/database/client"
import { createPostgresLinkLookup } from "@slype/redirect/postgres"
import { createApp } from "./app"
import { createAuth } from "./lib/auth"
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
