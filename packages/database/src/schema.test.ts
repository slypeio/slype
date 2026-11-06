import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { createTestDatabase, skipWithoutPostgres } from "./test-database"

type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>

describe.skipIf(skipWithoutPostgres)("database schema", () => {
  let database: TestDatabase
  let workspaceId: string
  let domainId: string
  let otherDomainId: string

  function createLink(slug: string, linkDomainId = domainId) {
    return database.db.link.create({
      data: {
        workspaceId,
        domainId: linkDomainId,
        slug,
        destination: "https://example.com/pricing",
      },
    })
  }

  function createDomain(hostname: string) {
    return database.db.domain.create({ data: { workspaceId, hostname } })
  }

  beforeAll(async () => {
    database = await createTestDatabase()

    const workspace = await database.db.workspace.create({
      data: { name: "Acme", slug: "acme" },
    })
    workspaceId = workspace.id

    const domain = await createDomain("go.acme.com")
    const otherDomain = await createDomain("links.acme.com")

    domainId = domain.id
    otherDomainId = otherDomain.id
  }, 60_000)

  afterAll(async () => {
    await database?.drop()
  })

  describe("migrations", () => {
    it("should build every table in an empty database", async () => {
      const tables = await database.db.$queryRaw<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND tablename NOT LIKE '\_prisma%'
        ORDER BY tablename
      `

      expect(tables.map(table => table.tablename)).toEqual([
        "AbuseReport",
        "ApiKey",
        "Click",
        "Domain",
        "Link",
        "LinkCheck",
        "LinkTag",
        "Membership",
        "Outbox",
        "Tag",
        "Workspace",
      ])
    })

    it("should leave no difference between the migrations and the schema", async () => {
      const diff = await database
        .runPrisma([
          "migrate",
          "diff",
          "--from-config-datasource",
          "--to-schema",
          "prisma/schema.prisma",
          "--exit-code",
        ])
        .nothrow()

      expect(diff.exitCode).toBe(0)
    }, 30_000)

    it("should give the Click table no IP column", async () => {
      const columns = await database.db.$queryRaw<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'Click'
        ORDER BY column_name
      `

      expect(columns.map(column => column.column_name)).toEqual([
        "browser",
        "clickedAt",
        "country",
        "device",
        "domainId",
        "id",
        "isBot",
        "linkId",
        "referrer",
      ])
    })
  })

  describe("Link slugs", () => {
    describe("happy paths", () => {
      it("should keep the case the slug was typed in", async () => {
        const link = await createLink("Launch")

        expect(link.slug).toBe("Launch")
      })

      it("should find a link by a slug in another case", async () => {
        const link = await createLink("Docs")

        const found = await database.db.link.findUnique({
          where: { domainId_slug: { domainId, slug: "dOCS" } },
        })

        expect(found?.id).toBe(link.id)
      })

      it("should allow slugs that differ only in case on two domains", async () => {
        await createLink("Abc", domainId)
        const link = await createLink("abc", otherDomainId)

        expect(link.domainId).toBe(otherDomainId)
      })
    })

    describe("sad paths", () => {
      it("should reject slugs that differ only in case on one domain", async () => {
        await createLink("Xyz")

        const error = await createLink("xyz").catch((error: unknown) => error)

        expect(error).toMatchObject({ code: "P2002" })
      })
    })
  })

  describe("Domain hostnames", () => {
    it("should reject a hostname that differs only in case", async () => {
      const error = await createDomain("GO.acme.com").catch((error: unknown) => error)

      expect(error).toMatchObject({ code: "P2002" })
    })
  })

  describe("Link defaults", () => {
    it("should start active with no imported clicks", async () => {
      const link = await createLink("defaults")

      expect(link.status).toBe("active")
      expect(link.importedClicks).toBe(0)
    })
  })

  describe("Click", () => {
    it("should store a root click with no link", async () => {
      const click = await database.db.click.create({ data: { domainId } })

      expect(click.linkId).toBeNull()
    })

    it("should delete a link's clicks with the link", async () => {
      const link = await createLink("short-lived")
      const click = await database.db.click.create({ data: { domainId, linkId: link.id } })

      await database.db.link.delete({ where: { id: link.id } })

      expect(await database.db.click.findUnique({ where: { id: click.id } })).toBeNull()
    })
  })

  describe("ApiKey", () => {
    it("should delete a key limited to a domain with the domain", async () => {
      const domain = await createDomain("old.acme.com")
      const apiKey = await database.db.apiKey.create({
        data: {
          workspaceId,
          domainId: domain.id,
          name: "Deploy script",
          hashedKey: "4f1c7a3be2d94c60",
          scopes: ["links:write"],
        },
      })

      await database.db.domain.delete({ where: { id: domain.id } })

      expect(await database.db.apiKey.findUnique({ where: { id: apiKey.id } })).toBeNull()
    })
  })
})
