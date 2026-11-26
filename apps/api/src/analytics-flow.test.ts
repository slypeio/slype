import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createDomainChecker } from "./jobs/domain-checker"
import { getVerificationRecord } from "./services/domains/dns"
import { createDubLink } from "./services/importers/dub/test-dub"
import { createTestApp } from "./test-app"

const DUB_API_KEY = "dub_analytics_test_key"

describe.skipIf(skipWithoutPostgres)("analytics events", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let sequence = 0

  function getHostname() {
    sequence += 1
    return `go-events-${sequence}.acme.com`
  }

  async function findUserId(email: string) {
    const { id } = await testApp.db.user.findUniqueOrThrow({ where: { email } })

    return id
  }

  /** A workspace owner with no events left over from the setup. */
  async function createOwner() {
    const owner = await testApp.createOwner()
    const { userId } = await testApp.db.membership.findFirstOrThrow({
      where: { workspaceId: owner.workspaceId },
    })

    testApp.tracked.events.length = 0

    return { ...owner, userId }
  }

  async function createDomain(owner: { cookie: string; workspaceId: string }) {
    const hostname = getHostname()
    const { body } = await testApp.call(
      "domains/create",
      { workspaceId: owner.workspaceId, hostname },
      owner.cookie,
    )

    return { id: String(body.id), hostname }
  }

  function publishRecord(workspaceId: string, hostname: string) {
    const { name, value } = getVerificationRecord(workspaceId, hostname)
    testApp.dns.records.set(name, [value])
  }

  beforeAll(async () => {
    testApp = await createTestApp({ highseatSite: "site_slype_test" })
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  beforeEach(() => {
    testApp.tracked.events.length = 0
  })

  describe("signup", () => {
    it("sends signup without an invite", async () => {
      await testApp.signUp("events-signup@acme.com")

      expect(testApp.tracked.getEvents("signup")).toEqual([
        {
          event: "signup",
          userId: await findUserId("events-signup@acme.com"),
          properties: { invite: false },
        },
      ])
    })

    it("marks a signup that started from an invite", async () => {
      const owner = await createOwner()
      const { body } = await testApp.call(
        "members/createInvite",
        { workspaceId: owner.workspaceId, role: "member" },
        owner.cookie,
      )

      await testApp.signUp("events-invited@acme.com", { inviteToken: String(body.token) })

      expect(testApp.tracked.getEvents("signup")[0]?.properties).toEqual({ invite: true })
    })
  })

  describe("workspaces and members", () => {
    it("sends workspace_created from the dashboard", async () => {
      const owner = await testApp.createOwner()
      const { userId } = await testApp.db.membership.findFirstOrThrow({
        where: { workspaceId: owner.workspaceId },
      })

      expect(testApp.tracked.getEvents("workspace_created")).toEqual([
        {
          event: "workspace_created",
          userId,
          properties: { workspaceId: owner.workspaceId, source: "dashboard" },
        },
      ])
    })

    it("sends invite_created and invite_accepted", async () => {
      const owner = await createOwner()
      const { body } = await testApp.call(
        "members/createInvite",
        { workspaceId: owner.workspaceId, role: "member" },
        owner.cookie,
      )
      const guest = await testApp.signUp("events-guest@acme.com")
      const guestId = await findUserId("events-guest@acme.com")

      await testApp.call("members/acceptInvite", { token: body.token }, guest.cookie)
      // A second use by a member changes nothing, so it sends nothing.
      await testApp.call("members/acceptInvite", { token: body.token }, guest.cookie)

      const properties = { workspaceId: owner.workspaceId, role: "member" }

      expect(testApp.tracked.getEvents("invite_created")).toEqual([
        { event: "invite_created", userId: owner.userId, properties },
      ])
      expect(testApp.tracked.getEvents("invite_accepted")).toEqual([
        { event: "invite_accepted", userId: guestId, properties },
      ])
    })
  })

  describe("domains", () => {
    it("sends domain_added, then domain_verified once the record is found", async () => {
      const owner = await createOwner()
      const domain = await createDomain(owner)
      const verifyInput = { workspaceId: owner.workspaceId, domainId: domain.id }

      await testApp.call("domains/verify", verifyInput, owner.cookie)
      expect(testApp.tracked.getEvents("domain_verified")).toEqual([])

      publishRecord(owner.workspaceId, domain.hostname)
      await testApp.call("domains/verify", verifyInput, owner.cookie)
      await testApp.call("domains/verify", verifyInput, owner.cookie)

      const properties = { workspaceId: owner.workspaceId, domainId: domain.id }

      expect(testApp.tracked.getEvents("domain_added")).toEqual([
        { event: "domain_added", userId: owner.userId, properties },
      ])
      expect(testApp.tracked.getEvents("domain_verified")).toEqual([
        {
          event: "domain_verified",
          userId: owner.userId,
          properties: { ...properties, by: "user" },
        },
      ])
    })

    it("sends domain_verified from the background check, for the owner to be found later", async () => {
      const owner = await createOwner()
      const domain = await createDomain(owner)

      publishRecord(owner.workspaceId, domain.hostname)
      await testApp.db.domain.updateMany({ data: { lastCheckedAt: new Date() } })
      await testApp.db.domain.update({ where: { id: domain.id }, data: { lastCheckedAt: null } })
      await createDomainChecker({
        db: testApp.db,
        domains: testApp.domains,
        analytics: testApp.tracked.analytics,
      })()

      expect(testApp.tracked.getEvents("domain_verified")).toEqual([
        {
          event: "domain_verified",
          properties: { workspaceId: owner.workspaceId, domainId: domain.id, by: "check" },
        },
      ])
    })
  })

  describe("links and API keys", () => {
    it("sends link_created from the dashboard and from an API key", async () => {
      const owner = await createOwner()
      const domain = await createDomain(owner)
      const key = await testApp.createKey(owner)
      const link = { domainId: domain.id, destination: "https://acme.com/pricing" }

      expect(testApp.tracked.getEvents("api_key_created")).toEqual([
        {
          event: "api_key_created",
          userId: owner.userId,
          properties: { workspaceId: owner.workspaceId, domainLimited: false },
        },
      ])

      await testApp.call("links/create", { workspaceId: owner.workspaceId, ...link }, owner.cookie)
      await testApp.rest("POST", `/workspaces/${owner.workspaceId}/links`, { key, body: link })

      expect(testApp.tracked.getEvents("link_created")).toEqual([
        {
          event: "link_created",
          userId: owner.userId,
          properties: { workspaceId: owner.workspaceId, source: "dashboard", count: 1 },
        },
        {
          event: "link_created",
          userId: owner.userId,
          properties: { workspaceId: owner.workspaceId, source: "api", count: 1 },
        },
      ])
    })
  })

  describe("imports", () => {
    it("sends import_previewed on each preview, and import_started once per save", async () => {
      const owner = await createOwner()
      const hostname = getHostname()

      testApp.dub.workspaces.set(DUB_API_KEY, {
        name: "Acme Events",
        slug: "acme-events",
        domains: [{ slug: hostname }],
        links: [
          createDubLink({ domain: hostname, key: "one", url: "https://acme.com/one" }),
          createDubLink({ domain: hostname, key: "two", url: "https://acme.com/two" }),
        ],
      })

      const input = { workspaceId: owner.workspaceId, apiKey: DUB_API_KEY }

      await testApp.call("imports/dub", input, owner.cookie)
      await testApp.call("imports/dub", input, owner.cookie)
      await testApp.call("imports/dub", { ...input, dryRun: false }, owner.cookie)

      const { workspaceId, userId } = owner

      expect(testApp.tracked.events).toEqual([
        { event: "import_previewed", userId, properties: { workspaceId } },
        { event: "import_previewed", userId, properties: { workspaceId } },
        { event: "import_started", userId, properties: { workspaceId } },
        { event: "import_completed", userId, properties: { workspaceId, links: 2, domains: 1 } },
        { event: "link_created", userId, properties: { workspaceId, source: "import", count: 2 } },
      ])
    })

    it("sends workspace_created for a workspace made from a Dub key", async () => {
      const owner = await createOwner()

      testApp.dub.workspaces.set(DUB_API_KEY, {
        name: "Acme From Dub",
        slug: "acme-from-dub",
        // Dub names the workspace only through a link's workspace id.
        links: [createDubLink({ domain: getHostname(), key: "one" })],
      })

      const { body } = await testApp.call(
        "imports/createWorkspace",
        { apiKey: DUB_API_KEY },
        owner.cookie,
      )

      expect(testApp.tracked.getEvents("workspace_created")).toEqual([
        {
          event: "workspace_created",
          userId: owner.userId,
          properties: { workspaceId: String(body.id), source: "import" },
        },
      ])
    })
  })

  describe("redirects", () => {
    it("sends nothing when a visitor follows a short link", async () => {
      const owner = await createOwner()
      const domain = await createDomain(owner)

      publishRecord(owner.workspaceId, domain.hostname)
      await testApp.call(
        "domains/verify",
        { workspaceId: owner.workspaceId, domainId: domain.id },
        owner.cookie,
      )
      await testApp.call(
        "links/create",
        {
          workspaceId: owner.workspaceId,
          domainId: domain.id,
          slug: "go",
          destination: "https://acme.com",
        },
        owner.cookie,
      )
      testApp.tracked.events.length = 0

      const response = await testApp.handleRedirect(new Request(`http://${domain.hostname}/go`))

      expect(response.status).toBe(302)
      expect(testApp.tracked.events).toEqual([])
    })
  })
})
