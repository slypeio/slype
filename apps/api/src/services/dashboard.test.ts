import { afterAll, describe, expect, it } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createClient } from "@slype/database/client"
import { createPostgresLinkLookup } from "@slype/redirect/postgres"
import { createApp } from "../app"
import { createAuth } from "../lib/auth"
import { createBackgroundTasks } from "../lib/shutdown"
import { createTestAnalytics } from "./analytics/test-analytics"
import { createDashboardFiles } from "./dashboard"
import { caddyDomainSetup } from "./domains/caddy-setup"
import { createDnsResolver } from "./domains/dns"
import { createFaviconService } from "./favicons"

const PAGE = '<!doctype html><div id="root"></div>'
const SCRIPT = "console.log('dashboard')"

const parent = await mkdtemp(join(tmpdir(), "slype-dashboard-"))
const root = join(parent, "dist")
await mkdir(join(root, "assets"), { recursive: true })
await writeFile(join(root, "index.html"), PAGE)
await writeFile(join(root, "assets", "index-abc123.js"), SCRIPT)
// A file beside the build, which no request may reach.
await writeFile(join(parent, "secret.txt"), "secret")

afterAll(() => rm(parent, { recursive: true, force: true }))

const dashboard = createDashboardFiles(root)

const db = createClient("postgresql://localhost/unused")
const app = createApp({
  db,
  auth: createAuth({
    db,
    secret: "test-secret-that-is-long-enough-to-pass",
    baseURL: "http://localhost:6773",
  }),
  linkLookup: createPostgresLinkLookup(db),
  domains: {
    resolver: createDnsResolver(),
    setup: caddyDomainSetup,
    invalidateDomain() {},
    dashboardHostname: "localhost",
  },
  dubFetch: async () => new Response(null, { status: 500 }),
  analytics: createTestAnalytics().analytics,
  waitUntil: createBackgroundTasks().waitUntil,
  favicons: createFaviconService(),
  dashboard,
})

describe("createDashboardFiles", () => {
  it("serves the page at the root", async () => {
    const response = await dashboard.serve("/")

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toStartWith("text/html")
    expect(response.headers.get("cache-control")).toBe("no-cache")
    expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'none'")
    expect(await response.text()).toBe(PAGE)
  })

  it("serves the page for a deep link", async () => {
    const response = await dashboard.serve("/links/0b6f3c2e-6a1d-4e7a-9d8c-2f1a3b4c5d6e")

    expect(response.status).toBe(200)
    expect(await response.text()).toBe(PAGE)
  })

  it("serves the page for `/index.html` with the page headers", async () => {
    const response = await dashboard.serve("/index.html")

    expect(response.headers.get("cache-control")).toBe("no-cache")
    expect(await response.text()).toBe(PAGE)
  })

  it("serves a hashed asset with a long cache", async () => {
    const response = await dashboard.serve("/assets/index-abc123.js")

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toStartWith("text/javascript")
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
    expect(await response.text()).toBe(SCRIPT)
  })

  it("answers 404 for a missing file rather than the page", async () => {
    const response = await dashboard.serve("/assets/missing-abc123.js")

    expect(response.status).toBe(404)
  })

  it("never serves a file outside the build", async () => {
    for (const pathname of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt"]) {
      const response = await dashboard.serve(pathname)

      expect(response.status).toBe(404)
    }
  })

  it("answers 404 for a path it cannot decode", async () => {
    const response = await dashboard.serve("/%E0%A4%A.js")

    expect(response.status).toBe(404)
  })

  it("answers 404 when the build has no page", async () => {
    const response = await createDashboardFiles(join(parent, "missing")).serve("/")

    expect(response.status).toBe(404)
  })
})

describe("the app with a dashboard", () => {
  it("serves the page for a dashboard route", async () => {
    const response = await app.request("/sign-in")

    expect(response.status).toBe(200)
    expect(await response.text()).toBe(PAGE)
  })

  it("keeps `/api` routes on the API", async () => {
    const health = await app.request("/api/health")

    expect(await health.json()).toEqual({ status: "ok" })
    expect((await app.request("/api/missing")).status).toBe(404)
    expect((await app.request("/api")).status).toBe(404)
  })

  it("answers HEAD with no body", async () => {
    const response = await app.request("/sign-in", { method: "HEAD" })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe("")
  })
})
