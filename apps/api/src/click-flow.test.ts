import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  spyOn,
} from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createRedirectHandler } from "@slype/redirect"
import { createPostgresClickStorage, createPostgresLinkLookup } from "@slype/redirect/postgres"
import { createServerFetch } from "./lib/host-routing"
import { createBackgroundTasks } from "./lib/shutdown"
import { createCountryLookup } from "./services/country-lookup"
import { createTestApp } from "./test-app"

const DATABASE_PATH = new URL("services/testdata/country-test.mmdb", import.meta.url).pathname
const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
const HOSTNAME = "go.acme.com"
const VISITOR_IP = "81.2.69.160" // A British address in the test database.

// The server's only client is this test, on loopback, so loopback plays the trusted proxy.
const TRUSTED_PROXIES = ["127.0.0.1", "::1"]

/** Real clicks through a real server: the redirect, the buffer and Postgres, with no stubs. */
describe.skipIf(skipWithoutPostgres)("click flow", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let server: ReturnType<typeof Bun.serve>
  let settleClicks: () => Promise<void>
  let closeClicks: () => Promise<void>
  let cookie: string
  let workspaceId: string
  let domainId: string
  let linkId: string

  const logSpies: Mock<typeof console.log>[] = []

  async function visit(path: string, headers: Record<string, string>) {
    const response = await fetch(new URL(path, server.url), {
      redirect: "manual",
      headers: { host: HOSTNAME, ...headers },
    })

    await settleClicks()

    return response
  }

  /** Starts the production server wiring on a random port, with this test's database. */
  function startServer(trustedProxies: string[]) {
    const { db } = testApp
    const linkLookup = createPostgresLinkLookup(db)
    const clickStorage = createPostgresClickStorage(db, { flushIntervalMs: 60_000 })
    const backgroundTasks = createBackgroundTasks()
    const countryLookup = createCountryLookup({ path: DATABASE_PATH, trustedProxies })
    const handler = createRedirectHandler({ linkLookup, clickStorage, countryLookup })

    return {
      server: Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: createServerFetch({
          dashboardHostname: "localhost",
          app: testApp.app,
          handleRedirect: request => handler(request, backgroundTasks.waitUntil),
          trustedProxies,
        }),
      }),
      settleClicks: async () => {
        await backgroundTasks.settle()
        await clickStorage.flush()
      },
      closeClicks: () => clickStorage.close(),
    }
  }

  /** Dumps every row of every table as text. */
  async function dumpDatabase() {
    const tables = await testApp.db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    `
    const rows = await Promise.all(
      tables.map(({ tablename }) =>
        testApp.db.$queryRawUnsafe<unknown[]>(`SELECT to_jsonb(row)::text FROM "${tablename}" row`),
      ),
    )

    return JSON.stringify(rows)
  }

  beforeAll(async () => {
    testApp = await createTestApp()
    const { db } = testApp

    const proxied = startServer(TRUSTED_PROXIES)
    server = proxied.server
    settleClicks = proxied.settleClicks
    closeClicks = proxied.closeClicks

    const signUp = await testApp.signUp("owner@acme.com")
    cookie = signUp.cookie

    const { body } = await testApp.call("workspaces/create", { name: "Acme", slug: "acme" }, cookie)
    workspaceId = String(body.id)

    const domain = await db.domain.create({
      data: {
        workspaceId,
        hostname: HOSTNAME,
        verificationStatus: "verified",
        rootUrl: "https://acme.com/",
        importedClicks: 40,
      },
    })
    domainId = domain.id

    const link = await db.link.create({
      data: {
        workspaceId,
        domainId,
        slug: "launch",
        destination: "https://acme.com/launch",
        importedClicks: 100,
      },
    })
    linkId = link.id
  }, 60_000)

  afterAll(async () => {
    await server?.stop(true)
    await closeClicks?.()
    await testApp?.drop()
  })

  beforeEach(() => {
    logSpies.push(
      spyOn(console, "log"),
      spyOn(console, "info"),
      spyOn(console, "warn"),
      spyOn(console, "error"),
    )
  })

  afterEach(async () => {
    await testApp.db.click.deleteMany()

    for (const spy of logSpies.splice(0)) {
      spy.mockRestore()
    }
  })

  it("should fill a click from a real request after the response", async () => {
    const response = await visit("/launch", {
      "user-agent": CHROME,
      referer: "https://news.example.org/post",
      "x-forwarded-for": VISITOR_IP,
    })
    const clicks = await testApp.db.click.findMany()

    expect(response.status).toBe(302)
    expect(clicks).toMatchObject([
      {
        linkId,
        domainId,
        country: "GB",
        device: "desktop",
        browser: "Chrome",
        referrer: "https://news.example.org/post",
        isBot: false,
      },
    ])
  })

  it("should not let a client forge its country with no trusted proxy", async () => {
    const direct = startServer([])

    await fetch(new URL("/launch", direct.server.url), {
      redirect: "manual",
      headers: { host: HOSTNAME, "user-agent": CHROME, "x-forwarded-for": VISITOR_IP },
    })
    await direct.settleClicks()
    await direct.closeClicks()
    await direct.server.stop(true)

    expect(await testApp.db.click.findMany()).toMatchObject([{ country: null }])
  })

  it("should flag a known bot and leave it out of the totals", async () => {
    await visit("/launch", { "user-agent": CHROME, "x-forwarded-for": VISITOR_IP })
    const botResponse = await visit("/launch", {
      "user-agent": GOOGLEBOT,
      "x-forwarded-for": VISITOR_IP,
    })
    await visit("/", { "user-agent": GOOGLEBOT, "x-forwarded-for": VISITOR_IP })

    const bots = await testApp.db.click.count({ where: { isBot: true } })
    const linkStats = await testApp.call("stats/link", { workspaceId, linkId }, cookie)
    const domainStats = await testApp.call("stats/domain", { workspaceId, domainId }, cookie)
    const workspaceStats = await testApp.call("stats/workspace", { workspaceId }, cookie)

    expect(botResponse.status).toBe(302)
    expect(bots).toBe(2)
    expect(linkStats.body).toMatchObject({ lifetimeClicks: 101, clicks: 1 })
    expect(domainStats.body).toMatchObject({ lifetimeClicks: 141, clicks: 1 })
    expect(workspaceStats.body).toMatchObject({ lifetimeClicks: 141, clicks: 1 })
  })

  it("should keep the visitor's IP out of the database and the logs", async () => {
    await visit("/launch", { "user-agent": CHROME, "x-forwarded-for": VISITOR_IP })
    await visit("/launch", { "user-agent": GOOGLEBOT, "x-forwarded-for": VISITOR_IP })
    await visit("/", { "user-agent": CHROME, "x-forwarded-for": VISITOR_IP })

    const dump = await dumpDatabase()
    const logged = JSON.stringify(logSpies.map(spy => spy.mock.calls))

    expect(dump).toContain('\\"country\\": \\"GB\\"')
    expect(dump).not.toContain(VISITOR_IP)
    expect(logged).not.toContain(VISITOR_IP)
  })
})
