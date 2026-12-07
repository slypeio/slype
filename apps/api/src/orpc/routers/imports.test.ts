import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test"
import { findDomainByHostname, type Prisma, type PrismaClient } from "@slype/database/client"
import { skipWithoutPostgres } from "@slype/database/test-database"
import type { ImportReport } from "../../services/importers/dub/plan"
import { previewDubImport } from "../../services/importers/dub/run"
import { createDubLink } from "../../services/importers/dub/test-dub"
import { createTestApp } from "../../test-app"

const API_KEY = "dub_test_key"
const OTHER_API_KEY = "dub_other_key"

describe.skipIf(skipWithoutPostgres)("imports", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let sequence = 0

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  beforeEach(() => {
    testApp.dub.workspaces.clear()
    testApp.dub.requests.length = 0
  })

  /** A Dub workspace with a hostname of its own, because hostnames are unique across tests. */
  function seedDub() {
    sequence += 1

    const hostname = `go-import-${sequence}.acme.com`

    testApp.dub.workspaces.set(API_KEY, {
      name: "Acme Marketing",
      slug: `acme-marketing-${sequence}`,
      domains: [{ slug: hostname, notFoundUrl: "https://acme.com/404" }],
      tags: ["launch", "unused"],
      links: [
        createDubLink({ domain: hostname, key: "_root", url: "", clicks: 3335 }),
        createDubLink({
          domain: hostname,
          key: "pricing",
          url: "https://acme.com/pricing",
          clicks: 90,
          tags: [{ name: "launch" }],
        }),
        createDubLink({ domain: hostname, key: "Pricing", clicks: 5 }),
        createDubLink({ domain: hostname, key: "retired", archived: true, clicks: 146 }),
        createDubLink({ domain: "git.new", key: "slype", clicks: 142 }),
      ],
    })

    return hostname
  }

  function getDubWorkspace() {
    const workspace = testApp.dub.workspaces.get(API_KEY)

    if (!workspace) {
      throw new Error("Call seedDub first.")
    }

    return workspace
  }

  function runImport(
    owner: { cookie: string; workspaceId: string },
    input: { dryRun?: boolean; apiKey?: string } = {},
  ) {
    return testApp.call<ImportReport>(
      "imports/dub",
      { workspaceId: owner.workspaceId, apiKey: API_KEY, ...input },
      owner.cookie,
    )
  }

  function countRows(workspaceId: string) {
    return Promise.all([
      testApp.db.domain.count({ where: { workspaceId } }),
      testApp.db.link.count({ where: { workspaceId } }),
      testApp.db.tag.count({ where: { workspaceId } }),
      testApp.db.outbox.count(),
    ])
  }

  describe("happy paths", () => {
    it("should save domains, tags and links", async () => {
      const owner = await testApp.createOwner()
      const hostname = seedDub()

      const { status, body } = await runImport(owner, { dryRun: false })

      const domain = await testApp.db.domain.findFirstOrThrow({ where: { hostname } })
      const links = await testApp.db.link.findMany({
        where: { domainId: domain.id },
        include: { tags: { include: { tag: true } } },
        orderBy: { slug: "asc" },
      })
      const tags = await testApp.db.tag.findMany({
        where: { workspaceId: owner.workspaceId },
        orderBy: { name: "asc" },
      })

      expect(status).toBe(200)
      expect(body.links).toEqual({ create: 2, updateClicks: 0, unchanged: 0 })
      expect(domain).toMatchObject({
        workspaceId: owner.workspaceId,
        importedClicks: 3335,
        rootUrl: null,
        notFoundUrl: "https://acme.com/404",
      })
      expect(links).toMatchObject([
        {
          slug: "pricing",
          destination: "https://acme.com/pricing",
          status: "active",
          importedClicks: 90,
          createdAt: new Date("2026-01-15T10:00:00.000Z"),
          tags: [{ tag: { name: "launch" } }],
        },
        { slug: "retired", status: "archived", importedClicks: 146, tags: [] },
      ])
      expect(tags.map(tag => tag.name)).toEqual(["launch", "unused"])
    })

    it("should create imported domains as pending, so they serve nothing", async () => {
      const owner = await testApp.createOwner()
      const hostname = seedDub()

      await runImport(owner, { dryRun: false })

      const domain = await testApp.db.domain.findFirstOrThrow({ where: { hostname } })
      const response = await testApp.handleRedirect(new Request(`https://${hostname}/pricing`))

      expect(domain.verificationStatus).toBe("pending")
      expect(domain.verifiedAt).toBeNull()
      expect(response.status).toBe(404)
    })

    it("should queue each saved link in `Outbox`", async () => {
      const owner = await testApp.createOwner()
      const hostname = seedDub()

      await runImport(owner, { dryRun: false })

      const rows = await testApp.db.outbox.findMany({
        where: { hostname },
        orderBy: { slug: "asc" },
      })
      // Other tests in this file import a "pricing" link too, so the domain picks this one.
      const link = await testApp.db.link.findFirstOrThrow({
        where: { slug: "pricing", domain: { hostname } },
      })

      expect(rows.map(row => [row.action, row.slug])).toEqual([
        ["upsert", "pricing"],
        ["upsert", "retired"],
      ])
      expect(rows[0]?.payload).toMatchObject({ destination: link.destination, status: "active" })
    })

    it("should report the collision, the archived link and the skipped domain", async () => {
      const owner = await testApp.createOwner()
      const hostname = seedDub()

      const { body } = await runImport(owner)

      expect(body.collisions).toMatchObject([{ shortLink: `${hostname}/Pricing`, clicks: 5 }])
      expect(body.archived).toMatchObject([{ shortLink: `${hostname}/retired`, clicks: 146 }])
      expect(body.skippedDomains).toMatchObject([{ hostname: "git.new", links: 1, clicks: 142 }])
      expect(body.domainsWithoutRootUrl).toEqual([hostname])
    })

    it("should create a workspace from Dub's name and slug", async () => {
      const { cookie } = await testApp.createOwner()

      seedDub()

      const { status, body } = await testApp.call<{ name: string; slug: string; id: string }>(
        "imports/createWorkspace",
        { apiKey: API_KEY },
        cookie,
      )
      const role = await testApp.db.membership.findFirstOrThrow({
        where: { workspaceId: body.id },
      })

      expect(status).toBe(200)
      expect(body.name).toBe("Acme Marketing")
      expect(role.role).toBe("owner")
    })
  })

  describe("dry runs", () => {
    it("should be the default, and write nothing", async () => {
      const owner = await testApp.createOwner()

      seedDub()

      const before = await countRows(owner.workspaceId)
      const { status, body } = await runImport(owner)
      const after = await countRows(owner.workspaceId)

      expect(status).toBe(200)
      expect(body.links.create).toBe(2)
      expect(after).toEqual(before)
    })

    it("should match what the real import then does", async () => {
      const owner = await testApp.createOwner()

      seedDub()

      const dryRun = await runImport(owner)
      const saved = await runImport(owner, { dryRun: false })

      expect(saved.body).toEqual(dryRun.body)
    })

    it("should run in a transaction that Postgres keeps read-only", async () => {
      const { workspaceId } = await testApp.createOwner()
      const { db } = testApp

      // The same preview, with a write added where the importer could one day place one.
      const writingDb = {
        $transaction: (callback: (transaction: Prisma.TransactionClient) => Promise<unknown>) =>
          db.$transaction(async transaction => {
            await callback(transaction)
            await transaction.tag.create({ data: { workspaceId, name: "written" } })
          }),
      } as unknown as PrismaClient

      const preview = previewDubImport({
        db: writingDb,
        workspaceId,
        snapshot: { workspace: null, domains: [], tags: [], links: [] },
      })

      expect(preview).rejects.toThrow("read-only transaction")
      await preview.catch(() => {})

      expect(await db.tag.count({ where: { workspaceId } })).toBe(0)
    })

    it("should only send GET requests to Dub, for a dry run and a real import", async () => {
      const owner = await testApp.createOwner()

      seedDub()

      await runImport(owner)
      await runImport(owner, { dryRun: false })

      expect(new Set(testApp.dub.requests.map(request => request.method))).toEqual(new Set(["GET"]))
    })
  })

  describe("sad paths", () => {
    it("should answer 401 without a session", async () => {
      const { workspaceId } = await testApp.createOwner()

      const { status } = await testApp.call("imports/dub", { workspaceId, apiKey: API_KEY })

      expect(status).toBe(401)
    })

    it("should answer 403 to a member, who cannot add domains", async () => {
      const owner = await testApp.createOwner()
      const member = await testApp.createOwner()
      const user = await testApp.db.membership.findFirstOrThrow({
        where: { workspaceId: member.workspaceId },
      })

      await testApp.db.membership.create({
        data: { workspaceId: owner.workspaceId, userId: user.userId, role: "member" },
      })
      seedDub()

      const { status } = await runImport({ ...member, workspaceId: owner.workspaceId })

      expect(status).toBe(403)
    })

    it("should answer 403 for another workspace", async () => {
      const owner = await testApp.createOwner()
      const stranger = await testApp.createOwner()

      seedDub()

      const { status } = await runImport({ ...stranger, workspaceId: owner.workspaceId })

      expect(status).toBe(403)
    })

    it("should answer 400 when Dub refuses the key, without echoing it", async () => {
      const owner = await testApp.createOwner()

      const { status, body } = await runImport(owner, { apiKey: "dub_wrong_key" })

      expect(status).toBe(400)
      expect(JSON.stringify(body)).not.toContain("dub_wrong_key")
    })

    it.each([
      ["a newline", "dub_secret\nvalue"],
      ["CRLF", "dub_secret\r\nvalue"],
      ["a NUL", "dub_secret\0value"],
      ["non-Latin text", "dub_secret\u0416value"],
    ])(
      "should refuse a key with %s before any request, without logging it",
      async (_name, apiKey) => {
        const owner = await testApp.createOwner()
        const logged = spyOn(console, "error")

        const { status, body } = await runImport(owner, { apiKey })
        const messages = JSON.stringify(logged.mock.calls.map(call => call.map(String)))

        logged.mockRestore()

        expect(status).toBe(400)
        expect(JSON.stringify(body)).not.toContain("dub_secret")
        expect(messages).not.toContain("dub_secret")
        expect(testApp.dub.requests).toEqual([])
      },
    )

    it("should answer 502 without logging the key when the network fails", async () => {
      const owner = await testApp.createOwner()
      const logged = spyOn(console, "error").mockImplementation(() => {})

      testApp.dub.state.failure = new TypeError(`Header has invalid value: 'Bearer ${API_KEY}'`)

      const { status, body } = await runImport(owner)
      const messages = JSON.stringify(logged.mock.calls.map(call => call.map(String)))

      testApp.dub.state.failure = undefined
      logged.mockRestore()

      expect(status).toBe(502)
      expect(JSON.stringify(body)).not.toContain(API_KEY)
      expect(messages).not.toContain(API_KEY)
    })

    it("should answer 502 when Dub sends a body that is not JSON", async () => {
      const owner = await testApp.createOwner()
      const logged = spyOn(console, "error").mockImplementation(() => {})

      testApp.dub.state.body = "<html>Bad gateway</html>"

      const { status } = await runImport(owner)

      testApp.dub.state.body = undefined
      logged.mockRestore()

      expect(status).toBe(502)
    })

    it("should roll everything back when a late write fails", async () => {
      const owner = await testApp.createOwner()
      const hostname = seedDub()
      const logged = spyOn(console, "error").mockImplementation(() => {})

      await testApp.db.$executeRawUnsafe(`
        CREATE FUNCTION refuse_outbox() RETURNS trigger AS $$
        BEGIN RAISE EXCEPTION 'outbox refused'; END
        $$ LANGUAGE plpgsql
      `)
      await testApp.db.$executeRawUnsafe(`
        CREATE TRIGGER refuse_outbox BEFORE INSERT ON "Outbox"
        FOR EACH ROW EXECUTE FUNCTION refuse_outbox()
      `)

      const { status } = await runImport(owner, { dryRun: false })

      await testApp.db.$executeRawUnsafe(`DROP TRIGGER refuse_outbox ON "Outbox"`)
      await testApp.db.$executeRawUnsafe("DROP FUNCTION refuse_outbox")
      logged.mockRestore()

      const [domains, links, tags] = await countRows(owner.workspaceId)
      const domain = await findDomainByHostname(testApp.db, hostname)

      expect(status).toBe(500)
      expect([domains, links, tags]).toEqual([0, 0, 0])
      expect(domain).toBeNull()
    })

    it("should stay off the public REST API", async () => {
      const owner = await testApp.createOwner()
      const key = await testApp.createKey(owner)

      const { status } = await testApp.rest(
        "POST",
        `/workspaces/${owner.workspaceId}/imports/dub`,
        {
          key,
          body: { apiKey: API_KEY },
        },
      )

      expect(status).toBe(404)
    })

    it("should refuse a workspace slug that a stranger holds", async () => {
      const { cookie } = await testApp.createOwner()
      const stranger = await testApp.createOwner()
      const taken = await testApp.db.workspace.findFirstOrThrow({
        where: { id: stranger.workspaceId },
      })

      seedDub()
      getDubWorkspace().slug = taken.slug

      const { status } = await testApp.call("imports/createWorkspace", { apiKey: API_KEY }, cookie)

      expect(status).toBe(409)
    })
  })

  describe("reruns", () => {
    it("should add no rows and double no totals", async () => {
      const owner = await testApp.createOwner()
      const hostname = seedDub()

      await runImport(owner, { dryRun: false })

      const before = await countRows(owner.workspaceId)
      const { body } = await runImport(owner, { dryRun: false })
      const after = await countRows(owner.workspaceId)
      const domain = await testApp.db.domain.findFirstOrThrow({ where: { hostname } })
      const link = await testApp.db.link.findFirstOrThrow({
        where: { domainId: domain.id, slug: "pricing" },
      })

      expect(after).toEqual(before)
      expect(body.links).toEqual({ create: 0, updateClicks: 0, unchanged: 2 })
      expect(domain.importedClicks).toBe(3335)
      expect(link.importedClicks).toBe(90)
    })

    it("should replace totals that grew on Dub", async () => {
      const owner = await testApp.createOwner()
      const hostname = seedDub()

      await runImport(owner, { dryRun: false })

      const workspace = getDubWorkspace()

      workspace.links = workspace.links?.map(link => ({ ...link, clicks: link.clicks + 10 }))

      await runImport(owner, { dryRun: false })

      const domain = await testApp.db.domain.findFirstOrThrow({ where: { hostname } })
      const link = await testApp.db.link.findFirstOrThrow({
        where: { domainId: domain.id, slug: "pricing" },
      })

      expect(domain.importedClicks).toBe(3345)
      expect(link.importedClicks).toBe(100)
    })

    it("should bring back a link renamed or deleted in Slype, as the docs warn", async () => {
      const owner = await testApp.createOwner()
      const hostname = seedDub()

      await runImport(owner, { dryRun: false })

      const domain = await testApp.db.domain.findFirstOrThrow({ where: { hostname } })

      await testApp.db.link.updateMany({
        where: { domainId: domain.id, slug: "pricing" },
        data: { slug: "renamed" },
      })
      await testApp.db.link.deleteMany({ where: { domainId: domain.id, slug: "retired" } })
      await runImport(owner, { dryRun: false })

      const links = await testApp.db.link.findMany({
        where: { domainId: domain.id },
        orderBy: { slug: "asc" },
      })

      expect(links.map(link => [link.slug, link.importedClicks])).toEqual([
        ["pricing", 90],
        ["renamed", 90],
        ["retired", 146],
      ])
    })

    it("should keep a verified domain verified and pick up a new link", async () => {
      const owner = await testApp.createOwner()
      const hostname = seedDub()

      await runImport(owner, { dryRun: false })
      await testApp.db.domain.updateMany({
        where: { hostname },
        data: { verificationStatus: "verified", verifiedAt: new Date() },
      })
      testApp.domains.invalidateDomain(hostname)

      const workspace = getDubWorkspace()

      workspace.links?.push(createDubLink({ domain: hostname, key: "new-offer" }))

      await runImport(owner, { dryRun: false })

      const domain = await testApp.db.domain.findFirstOrThrow({ where: { hostname } })

      expect(domain.verificationStatus).toBe("verified")
    })

    it("should clear a cached miss, so a saved link serves at once", async () => {
      const owner = await testApp.createOwner()
      const hostname = seedDub()

      await runImport(owner, { dryRun: false })
      await testApp.db.domain.updateMany({
        where: { hostname },
        data: { verificationStatus: "verified", verifiedAt: new Date() },
      })
      testApp.domains.invalidateDomain(hostname)

      const request = new Request(`https://${hostname}/new-offer`)
      const missing = await testApp.handleRedirect(request)
      const workspace = getDubWorkspace()

      workspace.links?.push(createDubLink({ domain: hostname, key: "new-offer" }))

      await runImport(owner, { dryRun: false })

      const found = await testApp.handleRedirect(request)

      expect(missing.headers.get("location")).toBe("https://acme.com/404")
      expect(found.headers.get("location")).toBe("https://acme.com/pricing")
    })

    it("should return the existing workspace on a second create", async () => {
      const { cookie } = await testApp.createOwner()

      seedDub()

      const first = await testApp.call<{ id: string }>(
        "imports/createWorkspace",
        { apiKey: API_KEY },
        cookie,
      )
      const second = await testApp.call<{ id: string }>(
        "imports/createWorkspace",
        { apiKey: API_KEY },
        cookie,
      )

      expect(second.body.id).toBe(first.body.id)
    })
  })

  describe("edge cases", () => {
    it("should lift the idle limit for a caller who passed the checks", async () => {
      const owner = await testApp.createOwner()
      const lifted: number[] = []

      seedDub()

      function createRequest(cookie: string) {
        return new Request("http://localhost:6773/api/rpc/imports/dub", {
          method: "POST",
          headers: { "content-type": "application/json", "x-csrf-token": "orpc", cookie },
          body: JSON.stringify({
            json: { workspaceId: owner.workspaceId, apiKey: API_KEY },
            meta: [],
          }),
        })
      }

      const server = {
        requestIP: () => ({ address: "203.0.113.9" }),
        timeout: (_request: Request, seconds: number) => lifted.push(seconds),
      }

      const refused = await testApp.serverFetch(createRequest(""), server)
      const liftedWhenRefused = lifted.length
      const allowed = await testApp.serverFetch(createRequest(owner.cookie), server)

      expect(refused.status).toBe(401)
      expect(liftedWhenRefused).toBe(0)
      expect(allowed.status).toBe(200)
      expect(lifted).toEqual([0])
    })

    it("should leave a colliding Slype link as it is", async () => {
      const owner = await testApp.createOwner()
      const hostname = seedDub()

      await runImport(owner, { dryRun: false })

      const domain = await testApp.db.domain.findFirstOrThrow({ where: { hostname } })

      await testApp.db.link.updateMany({
        where: { domainId: domain.id, slug: "pricing" },
        data: { destination: "https://acme.com/edited-in-slype" },
      })

      const { body } = await runImport(owner, { dryRun: false })
      const link = await testApp.db.link.findFirstOrThrow({
        where: { domainId: domain.id, slug: "pricing" },
      })

      expect(link.destination).toBe("https://acme.com/edited-in-slype")
      expect(body.collisions.map(collision => collision.shortLink)).toContain(`${hostname}/pricing`)
    })

    it("should import nothing onto a domain that another workspace holds", async () => {
      const first = await testApp.createOwner()
      const second = await testApp.createOwner()
      const hostname = seedDub()

      await runImport(first, { dryRun: false })

      const { body } = await runImport(second, { dryRun: false })
      const links = await testApp.db.link.count({ where: { workspaceId: second.workspaceId } })

      expect(links).toBe(0)
      expect(body.skippedDomains.map(domain => domain.hostname)).toContain(hostname)
    })

    it("should import a second Dub workspace beside the first", async () => {
      const first = await testApp.createOwner()
      const second = await testApp.createOwner()

      seedDub()
      await runImport(first, { dryRun: false })

      const hostname = seedDub()

      testApp.dub.workspaces.set(OTHER_API_KEY, getDubWorkspace())

      await runImport(second, { dryRun: false, apiKey: OTHER_API_KEY })

      const domain = await testApp.db.domain.findFirstOrThrow({ where: { hostname } })

      expect(domain.workspaceId).toBe(second.workspaceId)
    })
  })
})
