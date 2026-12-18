import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createTestApp } from "../../test-app"

interface ClickInput {
  domainId: string
  linkId?: string
  clickedAt?: string
  country?: string
  device?: string
  browser?: string
  referrer?: string
  isBot?: boolean
}

interface Breakdown {
  value: string | null
  clicks: number
}

interface Stats {
  lifetimeClicks: number
  importedClicks: number
  clicks: number
  previousClicks: number
  from: string
  to: string
  timeZone: string
  timeline: { date: string; clicks: number }[]
  links: { id: string; hostname: string; slug: string; destination: string; clicks: number }[]
  countries: Breakdown[]
  devices: Breakdown[]
  browsers: Breakdown[]
  referrers: Breakdown[]
  link?: {
    slug: string
    destination: string
    domainId: string
    hostname: string
  }
  domain?: { hostname: string; shared: boolean }
}

const RANGE = { from: "2026-11-01", to: "2026-11-03" }
const IN_RANGE = "2026-11-02T12:00:00.000Z"

describe.skipIf(skipWithoutPostgres)("stats", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let sequence = 0

  function nextId() {
    sequence += 1
    return sequence
  }

  /** Signs up a user who owns a new workspace, so every test owns its data. */
  async function createOwner(timezone?: string) {
    const id = nextId()
    const { cookie } = await testApp.signUp(`owner-${id}@acme.com`)
    const { body } = await testApp.call(
      "workspaces/create",
      { name: "Acme", slug: `workspace-${id}`, timezone },
      cookie,
    )

    return { cookie, workspaceId: String(body.id) }
  }

  function createDomain(workspaceId: string | null, importedClicks = 0) {
    return testApp.db.domain.create({
      data: {
        workspaceId,
        hostname: `go-${nextId()}.acme.com`,
        verificationStatus: "verified",
        shared: workspaceId === null,
        importedClicks,
      },
    })
  }

  function createLink(workspaceId: string, domainId: string, importedClicks = 0) {
    return testApp.db.link.create({
      data: {
        workspaceId,
        domainId,
        slug: `link-${nextId()}`,
        destination: "https://acme.com/launch",
        importedClicks,
      },
    })
  }

  function createClicks(...clicks: ClickInput[]) {
    return testApp.db.click.createMany({
      data: clicks.map(click => ({ clickedAt: IN_RANGE, ...click })),
    })
  }

  function callStats(path: string, input: Record<string, unknown>, cookie: string) {
    return testApp.call<Stats>(`stats/${path}`, input, cookie)
  }

  async function getStats(path: string, input: Record<string, unknown>, cookie: string) {
    const { status, body } = await callStats(path, { ...RANGE, ...input }, cookie)

    expect(status).toBe(200)

    return body
  }

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  describe("happy paths", () => {
    it("should add a link's imported clicks to its lifetime total only", async () => {
      const { cookie, workspaceId } = await createOwner()
      const domain = await createDomain(workspaceId)
      const link = await createLink(workspaceId, domain.id, 1000)
      await createClicks({ domainId: domain.id, linkId: link.id })

      const stats = await getStats("getLink", { workspaceId, linkId: link.id }, cookie)

      expect(stats).toMatchObject({ lifetimeClicks: 1001, importedClicks: 1000, clicks: 1 })
    })

    it("should name the link it reports on", async () => {
      const { cookie, workspaceId } = await createOwner()
      const domain = await createDomain(workspaceId)
      const link = await createLink(workspaceId, domain.id)

      const stats = await getStats("getLink", { workspaceId, linkId: link.id }, cookie)

      expect(stats.link).toEqual({
        slug: link.slug,
        destination: "https://acme.com/launch",
        domainId: domain.id,
        hostname: domain.hostname,
      })
    })

    it("should name the domain it reports on", async () => {
      const { cookie, workspaceId } = await createOwner()
      const domain = await createDomain(workspaceId)

      const stats = await getStats("getDomain", { workspaceId, domainId: domain.id }, cookie)

      expect(stats.domain).toEqual({ hostname: domain.hostname, shared: false })
    })

    it("should total a domain's links, root clicks and both imported counts", async () => {
      const { cookie, workspaceId } = await createOwner()
      const domain = await createDomain(workspaceId, 500)
      const firstLink = await createLink(workspaceId, domain.id, 1000)
      const secondLink = await createLink(workspaceId, domain.id, 20)
      await createClicks(
        { domainId: domain.id, linkId: firstLink.id },
        { domainId: domain.id, linkId: secondLink.id },
        { domainId: domain.id },
      )

      const stats = await getStats("getDomain", { workspaceId, domainId: domain.id }, cookie)

      expect(stats).toMatchObject({ lifetimeClicks: 1523, importedClicks: 1520, clicks: 3 })
    })

    it("should total every domain and link in a workspace", async () => {
      const { cookie, workspaceId } = await createOwner()
      const firstDomain = await createDomain(workspaceId, 500)
      const secondDomain = await createDomain(workspaceId, 7)
      const link = await createLink(workspaceId, firstDomain.id, 1000)
      await createClicks(
        { domainId: firstDomain.id, linkId: link.id },
        { domainId: firstDomain.id },
        { domainId: secondDomain.id },
      )

      const stats = await getStats("getWorkspace", { workspaceId }, cookie)

      expect(stats).toMatchObject({ lifetimeClicks: 1510, importedClicks: 1507, clicks: 3 })
    })

    it("should count the same number of days before the range as the previous clicks", async () => {
      const { cookie, workspaceId } = await createOwner()
      const domain = await createDomain(workspaceId)
      await createClicks(
        { domainId: domain.id, clickedAt: "2026-10-28T23:59:59.000Z" },
        { domainId: domain.id, clickedAt: "2026-10-29T00:00:00.000Z" },
        { domainId: domain.id, clickedAt: "2026-10-31T23:59:59.000Z" },
        { domainId: domain.id, clickedAt: "2026-10-30T12:00:00.000Z", isBot: true },
        { domainId: domain.id },
      )

      const stats = await getStats("getWorkspace", { workspaceId }, cookie)

      expect(stats).toMatchObject({ clicks: 1, previousClicks: 2 })
    })

    it("should fill every day of the range, with empty days at zero", async () => {
      const { cookie, workspaceId } = await createOwner()
      const domain = await createDomain(workspaceId)
      await createClicks({ domainId: domain.id }, { domainId: domain.id })

      const { timeline } = await getStats("getWorkspace", { workspaceId }, cookie)

      expect(timeline).toEqual([
        { date: "2026-11-01", clicks: 0 },
        { date: "2026-11-02", clicks: 2 },
        { date: "2026-11-03", clicks: 0 },
      ])
    })

    it("should break clicks down by country, device and browser", async () => {
      const { cookie, workspaceId } = await createOwner()
      const domain = await createDomain(workspaceId)
      const details = { country: "PL", device: "mobile", browser: "Safari" }
      await createClicks(
        { domainId: domain.id, ...details },
        { domainId: domain.id, ...details },
        { domainId: domain.id, country: "DE", device: "desktop", browser: "Firefox" },
        { domainId: domain.id },
      )

      const stats = await getStats("getDomain", { workspaceId, domainId: domain.id }, cookie)

      expect(stats.countries).toEqual([
        { value: "PL", clicks: 2 },
        { value: "DE", clicks: 1 },
        { value: null, clicks: 1 },
      ])
      expect(stats.devices[0]).toEqual({ value: "mobile", clicks: 2 })
      expect(stats.browsers[0]).toEqual({ value: "Safari", clicks: 2 })
    })

    it("should group referrers by host", async () => {
      const { cookie, workspaceId } = await createOwner()
      const domain = await createDomain(workspaceId)
      await createClicks(
        { domainId: domain.id, referrer: "https://news.example.org/first?id=1" },
        { domainId: domain.id, referrer: "https://NEWS.example.org:8443/second" },
        { domainId: domain.id },
      )

      const { referrers } = await getStats("getWorkspace", { workspaceId }, cookie)

      expect(referrers).toEqual([
        { value: "news.example.org", clicks: 2 },
        { value: null, clicks: 1 },
      ])
    })

    it("should rank the top links and skip root clicks", async () => {
      const { cookie, workspaceId } = await createOwner()
      const domain = await createDomain(workspaceId)
      const quietLink = await createLink(workspaceId, domain.id)
      const busyLink = await createLink(workspaceId, domain.id)
      await createClicks(
        { domainId: domain.id, linkId: quietLink.id },
        { domainId: domain.id, linkId: busyLink.id },
        { domainId: domain.id, linkId: busyLink.id },
        { domainId: domain.id },
      )

      const { links } = await getStats("getWorkspace", { workspaceId }, cookie)

      expect(links).toEqual([
        {
          id: busyLink.id,
          hostname: domain.hostname,
          slug: busyLink.slug,
          destination: busyLink.destination,
          clicks: 2,
        },
        {
          id: quietLink.id,
          hostname: domain.hostname,
          slug: quietLink.slug,
          destination: quietLink.destination,
          clicks: 1,
        },
      ])
    })

    it("should let a plain member read stats", async () => {
      const { workspaceId } = await createOwner()
      const email = `member-${nextId()}@acme.com`
      const { cookie } = await testApp.signUp(email)
      const { id: userId } = await testApp.db.user.findUniqueOrThrow({ where: { email } })
      await testApp.db.membership.create({ data: { userId, workspaceId, role: "member" } })

      const { status } = await callStats("getWorkspace", { workspaceId }, cookie)

      expect(status).toBe(200)
    })
  })

  describe("bots", () => {
    it("should leave bots out of every total and breakdown", async () => {
      const { cookie, workspaceId } = await createOwner()
      const domain = await createDomain(workspaceId, 10)
      const link = await createLink(workspaceId, domain.id, 100)
      await createClicks(
        { domainId: domain.id, linkId: link.id, country: "PL" },
        { domainId: domain.id, linkId: link.id, country: "US", isBot: true },
        { domainId: domain.id, country: "US", isBot: true },
      )

      const linkStats = await getStats("getLink", { workspaceId, linkId: link.id }, cookie)
      const domainStats = await getStats("getDomain", { workspaceId, domainId: domain.id }, cookie)
      const workspaceStats = await getStats("getWorkspace", { workspaceId }, cookie)

      expect(linkStats).toMatchObject({ lifetimeClicks: 101, clicks: 1 })
      expect(domainStats).toMatchObject({ lifetimeClicks: 111, clicks: 1 })
      expect(workspaceStats).toMatchObject({ lifetimeClicks: 111, clicks: 1 })
      expect(workspaceStats.countries).toEqual([{ value: "PL", clicks: 1 }])
      expect(workspaceStats.links).toMatchObject([{ id: link.id, clicks: 1 }])
    })
  })

  describe("sad paths", () => {
    it("should answer 401 with no session", async () => {
      const { workspaceId } = await createOwner()

      const { status } = await callStats("getWorkspace", { workspaceId }, "")

      expect(status).toBe(401)
    })

    it("should answer 403 to a member of another workspace", async () => {
      const owner = await createOwner()
      const stranger = await createOwner()
      const domain = await createDomain(owner.workspaceId)
      const link = await createLink(owner.workspaceId, domain.id)
      const { workspaceId } = owner

      const statuses = await Promise.all([
        callStats("getLink", { workspaceId, linkId: link.id }, stranger.cookie),
        callStats("getDomain", { workspaceId, domainId: domain.id }, stranger.cookie),
        callStats("getWorkspace", { workspaceId }, stranger.cookie),
      ])

      expect(statuses.map(({ status }) => status)).toEqual([403, 403, 403])
    })

    it("should answer 404 for another workspace's link and domain", async () => {
      const owner = await createOwner()
      const stranger = await createOwner()
      const domain = await createDomain(owner.workspaceId)
      const link = await createLink(owner.workspaceId, domain.id)
      const { workspaceId } = stranger

      const statuses = await Promise.all([
        callStats("getLink", { workspaceId, linkId: link.id }, stranger.cookie),
        callStats("getDomain", { workspaceId, domainId: domain.id }, stranger.cookie),
      ])

      expect(statuses.map(({ status }) => status)).toEqual([404, 404])
    })

    it("should answer 400 for a range that ends before it starts", async () => {
      const { cookie, workspaceId } = await createOwner()

      const { status } = await callStats(
        "getWorkspace",
        { workspaceId, from: "2026-11-03", to: "2026-11-01" },
        cookie,
      )

      expect(status).toBe(400)
    })

    it("should answer 400 for a range over 366 days", async () => {
      const { cookie, workspaceId } = await createOwner()

      const { status } = await callStats(
        "getWorkspace",
        { workspaceId, from: "2025-01-01", to: "2026-01-03" },
        cookie,
      )

      expect(status).toBe(400)
    })

    it.each([
      [{ from: "0000-01-01" }],
      [{ to: "0000-01-01" }],
      [{ from: "9999-12-31" }],
      [{ to: "9999-12-31" }],
      [{ from: "0000-01-01", to: "9999-12-31" }],
      [{ from: "0000-01-01", to: "0000-01-02" }],
      [{ from: "9999-12-30", to: "9999-12-31" }],
      [{ from: "1999-12-31", to: "2000-01-01" }],
      [{ from: "2099-12-31", to: "2100-01-01" }],
    ])("should answer 400 for the extreme range %j", async range => {
      const { cookie, workspaceId } = await createOwner()

      const { status } = await callStats("getWorkspace", { workspaceId, ...range }, cookie)

      expect(status).toBe(400)
    })

    it.each([
      [{ from: "2000-01-01", to: "2000-01-02" }],
      [{ from: "2099-12-30", to: "2099-12-31" }],
    ])("should answer 200 for the range %j at the edge", async range => {
      const { cookie, workspaceId } = await createOwner()

      const { status } = await callStats("getWorkspace", { workspaceId, ...range }, cookie)

      expect(status).toBe(200)
    })

    it("should answer 400 for a date that is not a day", async () => {
      const { cookie, workspaceId } = await createOwner()

      const { status } = await callStats("getWorkspace", { workspaceId, from: "yesterday" }, cookie)

      expect(status).toBe(400)
    })
  })

  describe("edge cases", () => {
    it("should answer zeros for a workspace with no clicks", async () => {
      const { cookie, workspaceId } = await createOwner()

      const stats = await getStats("getWorkspace", { workspaceId }, cookie)

      expect(stats).toMatchObject({
        lifetimeClicks: 0,
        importedClicks: 0,
        clicks: 0,
        links: [],
        countries: [],
      })
    })

    it("should default to the last 30 days", async () => {
      const { cookie, workspaceId } = await createOwner()

      const { body } = await callStats("getWorkspace", { workspaceId }, cookie)

      expect(body.timeline).toHaveLength(30)
      expect(body.to).toBe(new Date().toISOString().slice(0, 10))
    })

    it("should count both ends of the range, and keep lifetime totals outside it", async () => {
      const { cookie, workspaceId } = await createOwner()
      const domain = await createDomain(workspaceId)
      const domainId = domain.id
      await createClicks(
        { domainId, clickedAt: "2026-10-31T23:59:59.999Z" },
        { domainId, clickedAt: "2026-11-01T00:00:00.000Z" },
        { domainId, clickedAt: "2026-11-03T23:59:59.999Z" },
        { domainId, clickedAt: "2026-11-04T00:00:00.000Z" },
      )

      const stats = await getStats("getWorkspace", { workspaceId }, cookie)

      expect(stats).toMatchObject({ lifetimeClicks: 4, clicks: 2 })
    })

    it("should start each day at midnight in the workspace's zone", async () => {
      const { cookie, workspaceId } = await createOwner("Europe/Warsaw")
      const { id: domainId } = await createDomain(workspaceId)
      // Warsaw runs one hour ahead of UTC in November.
      await createClicks(
        { domainId, clickedAt: "2026-10-31T22:59:59.999Z" },
        { domainId, clickedAt: "2026-10-31T23:00:00.000Z" },
        { domainId, clickedAt: "2026-11-03T22:59:59.999Z" },
        { domainId, clickedAt: "2026-11-03T23:00:00.000Z" },
      )

      const stats = await getStats("getWorkspace", { workspaceId }, cookie)

      expect(stats).toMatchObject({ timeZone: "Europe/Warsaw", lifetimeClicks: 4, clicks: 2 })
      expect(stats.timeline).toEqual([
        { date: "2026-11-01", clicks: 1 },
        { date: "2026-11-02", clicks: 0 },
        { date: "2026-11-03", clicks: 1 },
      ])
    })

    it("should follow a daylight saving change inside the range", async () => {
      // New York leaves daylight saving on November 1, so that day lasts 25 hours.
      const { cookie, workspaceId } = await createOwner("America/New_York")
      const { id: domainId } = await createDomain(workspaceId)
      await createClicks(
        { domainId, clickedAt: "2026-11-01T03:59:59.999Z" },
        { domainId, clickedAt: "2026-11-02T04:30:00.000Z" },
        { domainId, clickedAt: "2026-11-02T05:00:00.000Z" },
      )

      const { timeline } = await getStats("getWorkspace", { workspaceId }, cookie)

      expect(timeline).toEqual([
        { date: "2026-11-01", clicks: 1 },
        { date: "2026-11-02", clicks: 1 },
        { date: "2026-11-03", clicks: 0 },
      ])
    })

    it("should name a shared domain and mark it as shared", async () => {
      const { cookie, workspaceId } = await createOwner()
      const shared = await createDomain(null)
      await createLink(workspaceId, shared.id)

      const stats = await getStats("getDomain", { workspaceId, domainId: shared.id }, cookie)

      expect(stats.domain).toEqual({ hostname: shared.hostname, shared: true })
    })

    it("should show a workspace only its own part of a shared domain", async () => {
      const first = await createOwner()
      const second = await createOwner()
      const shared = await createDomain(null, 900)
      const firstLink = await createLink(first.workspaceId, shared.id, 10)
      const secondLink = await createLink(second.workspaceId, shared.id, 20)
      await createClicks(
        { domainId: shared.id, linkId: firstLink.id },
        { domainId: shared.id, linkId: secondLink.id },
        { domainId: shared.id, linkId: secondLink.id },
        { domainId: shared.id },
      )
      const { workspaceId, cookie } = first

      const domainStats = await getStats("getDomain", { workspaceId, domainId: shared.id }, cookie)
      const workspaceStats = await getStats("getWorkspace", { workspaceId }, cookie)

      expect(domainStats).toMatchObject({ lifetimeClicks: 11, importedClicks: 10, clicks: 1 })
      expect(workspaceStats).toMatchObject({ lifetimeClicks: 11, importedClicks: 10, clicks: 1 })
    })

    it("should answer 404 for a shared domain with none of the workspace's links", async () => {
      const { cookie, workspaceId } = await createOwner()
      const shared = await createDomain(null)

      const { status } = await callStats("getDomain", { workspaceId, domainId: shared.id }, cookie)

      expect(status).toBe(404)
    })
  })
})
