import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { connect } from "node:net"
import { createTestDatabase, skipWithoutPostgres } from "@slype/database/test-database"
import { createRedirectHandler, findRequestHostname } from "@slype/redirect"
import {
  createPostgresClickStorage,
  createPostgresLinkLookup,
  type PostgresClickStorage,
} from "@slype/redirect/postgres"
import { createHostRouter } from "./host-routing"
import { createBackgroundTasks, createShutdown } from "./shutdown"

type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>

describe("createHostRouter", () => {
  const routeByHost = createHostRouter({
    dashboardHostname: "app.slype.example",
    getHostname: findRequestHostname,
    handleApp: () => new Response("app"),
    handleRedirect: () => new Response("redirect"),
  })

  async function getTarget(url: string) {
    const response = await routeByHost(new Request(url), undefined)

    return response.text()
  }

  it("should send the dashboard host to the app", async () => {
    expect(await getTarget("https://app.slype.example/api/health")).toBe("app")
  })

  it("should send the dashboard host to the app on any port", async () => {
    expect(await getTarget("http://app.slype.example:6773/")).toBe("app")
  })

  it("should send a loopback host to the app", async () => {
    expect(await getTarget("http://127.0.0.1:6771/api/health")).toBe("app")
    expect(await getTarget("http://localhost:6771/api/health")).toBe("app")
    expect(await getTarget("http://[::1]:6771/api/health")).toBe("app")
  })

  it("should send every other host to the redirect handler", async () => {
    expect(await getTarget("https://go.acme.com/api/health")).toBe("redirect")
  })

  it("should send the TLS check to the app on any host", async () => {
    const target = await getTarget(
      "http://slype:6771/.well-known/slype/tls-check?domain=go.acme.com",
    )

    expect(target).toBe("app")
  })

  it("should send the cloud Worker's routes to the app on the dashboard host only", async () => {
    expect(await getTarget("https://app.slype.example/api/edge/clicks")).toBe("app")
    expect(await getTarget("https://go.acme.com/api/edge/clicks")).toBe("redirect")
  })

  it("should treat a subdomain of the dashboard host as another host", async () => {
    expect(await getTarget("https://go.app.slype.example/launch")).toBe("redirect")
  })
})

describe.skipIf(skipWithoutPostgres)("the server", () => {
  let database: TestDatabase
  let clickStorage: PostgresClickStorage
  let server: ReturnType<typeof Bun.serve>

  function get(path: string, host: string) {
    return fetch(new URL(path, server.url), { headers: { Host: host }, redirect: "manual" })
  }

  /** Sends bytes a `fetch` call refuses to send, and returns the response's status line. */
  function sendRawRequest(request: string) {
    const { promise, resolve, reject } = Promise.withResolvers<string>()
    const socket = connect(Number(server.port), "127.0.0.1", () => {
      socket.write(request)
    })

    socket.once("error", reject)
    socket.once("data", data => {
      socket.destroy()
      resolve(data.toString().split("\r\n")[0] ?? "")
    })

    return promise
  }

  beforeAll(async () => {
    database = await createTestDatabase()

    const { db } = database
    const workspace = await db.workspace.create({ data: { name: "Acme", slug: "acme" } })
    const domain = await db.domain.create({
      data: { workspaceId: workspace.id, hostname: "go.acme.com", verificationStatus: "verified" },
    })
    await db.link.create({
      data: {
        workspaceId: workspace.id,
        domainId: domain.id,
        slug: "launch",
        destination: "https://acme.com/launch",
      },
    })

    clickStorage = createPostgresClickStorage(db)
    const handleRedirect = createRedirectHandler({
      linkLookup: createPostgresLinkLookup(db),
      clickStorage,
    })
    server = Bun.serve({
      port: 0,
      fetch: createHostRouter({
        dashboardHostname: "app.slype.example",
        getHostname: findRequestHostname,
        handleApp: () => Response.json({ status: "ok" }),
        handleRedirect: request => handleRedirect(request),
      }),
    })
  }, 60_000)

  afterAll(async () => {
    await server?.stop(true)
    await clickStorage?.close()
    await database?.drop()
  })

  it("should read the host from the Host header", async () => {
    const response = await get("/launch", "go.acme.com")

    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("https://acme.com/launch")
  })

  it("should serve the API on the dashboard host", async () => {
    const response = await get("/api/health", "app.slype.example")

    expect(await response.json()).toEqual({ status: "ok" })
  })

  it("should answer 400 for a malformed Host header", async () => {
    const statusLine = await sendRawRequest("GET /launch HTTP/1.1\r\nHost: go.acme.com /x\r\n\r\n")

    expect(statusLine).toBe("HTTP/1.1 400 Bad Request")
  })

  it("should save a click recorded just before shutdown", async () => {
    const { db } = database
    const backgroundTasks = createBackgroundTasks()
    const storage = createPostgresClickStorage(db)
    const redirectHandler = createRedirectHandler({
      linkLookup: createPostgresLinkLookup(db),
      clickStorage: storage,
    })
    const shutDown = createShutdown({
      server: { stop: () => Promise.resolve() },
      backgroundTasks,
      clickStorage: storage,
    })
    const domain = await db.domain.findFirstOrThrow({ where: { hostname: "go.acme.com" } })
    const countBefore = await db.click.count({ where: { domainId: domain.id } })

    // Shutdown starts before the handler's timer can fire, as with a signal right after a response.
    await redirectHandler(new Request("https://go.acme.com/launch"), backgroundTasks.waitUntil)
    await shutDown()

    expect(await db.click.count({ where: { domainId: domain.id } })).toBe(countBefore + 1)
  })

  it("should answer 404 on a host with no domain", async () => {
    const response = await get("/api/health", "unknown.example.org")

    expect(response.status).toBe(404)
  })
})
