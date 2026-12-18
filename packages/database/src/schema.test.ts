import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { findDomainByHostname, findLinkBySlug } from "./lookup"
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
    it("should turn scopes into access levels and remove domain-limited grants", async () => {
      const ownerId = crypto.randomUUID()
      const grantWorkspaceId = crypto.randomUUID()
      const limitedDomainId = crypto.randomUUID()
      const writer = crypto.randomUUID()
      const reader = crypto.randomUUID()
      const limited = crypto.randomUUID()
      const upgraded = await createTestDatabase({
        before: "20261218160000_drop_grant_domain_limits",
        async seed(sql) {
          await sql`INSERT INTO "User" (id, name, email, "updatedAt")
            VALUES (${ownerId}, 'Ada', 'ada@example.com', now())`
          await sql`INSERT INTO "Workspace" (id, name, slug, "updatedAt")
            VALUES (${grantWorkspaceId}, 'Acme', 'acme', now())`
          await sql`INSERT INTO "Domain" (id, hostname, "workspaceId", "updatedAt")
            VALUES (${limitedDomainId}, 'go.acme.com', ${grantWorkspaceId}, now())`
          await sql`INSERT INTO "Credential" (id, "ownerId", name) VALUES
            (${writer}, ${ownerId}, 'Deploy script'),
            (${reader}, ${ownerId}, 'Reports'),
            (${limited}, ${ownerId}, 'Blog')`
          await sql`INSERT INTO "WorkspaceGrant" ("credentialId", "workspaceId", "domainId", scopes)
            VALUES
              (${writer}, ${grantWorkspaceId}, NULL, ARRAY['links:read', 'tags:write']),
              (${reader}, ${grantWorkspaceId}, NULL, ARRAY['links:read']),
              (${limited}, ${grantWorkspaceId}, ${limitedDomainId}, ARRAY['links:read'])`
        },
      })

      try {
        const grants = await upgraded.db.workspaceGrant.findMany({
          select: { credentialId: true, access: true },
          orderBy: { access: "asc" },
        })

        expect(grants).toEqual([
          { credentialId: reader, access: "read" },
          { credentialId: writer, access: "write" },
        ])
        expect(await upgraded.db.credential.findUnique({ where: { id: limited } })).toBeNull()
      } finally {
        await upgraded.drop()
      }
    })

    it("should build every table in an empty database", async () => {
      const tables = await database.db.$queryRaw<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND tablename NOT LIKE '\_prisma%'
        ORDER BY tablename
      `

      expect(tables.map(table => table.tablename)).toEqual([
        "AbuseReport",
        "Account",
        "ApiKey",
        "Click",
        "Credential",
        "Domain",
        "Instance",
        "Jwks",
        "Link",
        "LinkCheck",
        "LinkTag",
        "Membership",
        "OauthAccessToken",
        "OauthClient",
        "OauthClientAssertion",
        "OauthClientResource",
        "OauthConsent",
        "OauthRefreshToken",
        "OauthResource",
        "Outbox",
        "Session",
        "Tag",
        "User",
        "Verification",
        "Workspace",
        "WorkspaceGrant",
        "WorkspaceIcon",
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

  describe("Membership", () => {
    function createUser(email: string) {
      return database.db.user.create({ data: { name: "Test User", email } })
    }

    it("should refuse a membership for a user that does not exist", async () => {
      const error = await database.db.membership
        .create({ data: { userId: "019a0000-0000-7000-8000-000000000000", workspaceId } })
        .catch((error: unknown) => error)

      expect(error).toMatchObject({ code: "P2003" })
    })

    it("should remove memberships with their user", async () => {
      const user = await createUser("leaver@acme.com")
      await database.db.membership.create({ data: { userId: user.id, workspaceId } })

      await database.db.user.delete({ where: { id: user.id } })

      const count = await database.db.membership.count({ where: { userId: user.id } })

      expect(count).toBe(0)
    })
  })

  describe("Session", () => {
    it("should clear the active workspace when that workspace is deleted", async () => {
      const user = await database.db.user.create({
        data: { name: "Test User", email: "session@acme.com" },
      })
      const workspace = await database.db.workspace.create({
        data: { name: "Temporary", slug: "temporary" },
      })
      const session = await database.db.session.create({
        data: {
          userId: user.id,
          token: "session-token",
          expiresAt: new Date("2030-01-01"),
          activeWorkspaceId: workspace.id,
        },
      })

      await database.db.workspace.delete({ where: { id: workspace.id } })

      const updated = await database.db.session.findFirstOrThrow({ where: { id: session.id } })

      expect(updated.activeWorkspaceId).toBeNull()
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

        const found = await findLinkBySlug(database.db, domainId, "dOCS")

        expect(found?.id).toBe(link.id)
      })

      it("should find every link when lookups share a tick", async () => {
        await createLink("Batched")
        await createLink("Other")

        const links = await Promise.all(
          ["bATCHED", "Other", "batched", "Batched"].map(slug =>
            findLinkBySlug(database.db, domainId, slug),
          ),
        )

        expect(links.map(link => link?.slug)).toEqual(["Batched", "Other", "Batched", "Batched"])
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
    it("should find every domain when lookups share a tick", async () => {
      const domains = await Promise.all(
        ["GO.acme.com", "Links.Acme.com", "go.ACME.com", "go.acme.com"].map(hostname =>
          findDomainByHostname(database.db, hostname),
        ),
      )

      expect(domains.map(domain => domain?.hostname)).toEqual([
        "go.acme.com",
        "links.acme.com",
        "go.acme.com",
        "go.acme.com",
      ])
    })

    it("should reject a hostname that differs only in case", async () => {
      const error = await createDomain("GO.acme.com").catch((error: unknown) => error)

      expect(error).toMatchObject({ code: "P2002" })
    })
  })

  describe("Domain ownership", () => {
    it("should reject a domain with no workspace that is not shared", async () => {
      const error = await database.db.domain
        .create({ data: { hostname: "orphan.acme.com" } })
        .catch((error: unknown) => error)

      expect(String(error)).toContain("Domain_workspaceId_required")
    })

    it("should allow a shared domain with no workspace", async () => {
      const domain = await database.db.domain.create({
        data: { hostname: "shared.example.com", shared: true },
      })

      expect(domain.workspaceId).toBeNull()
    })
  })

  describe("Domain defaults", () => {
    it("should start with no imported clicks", async () => {
      const domain = await createDomain("new.acme.com")

      expect(domain.importedClicks).toBe(0)
    })
  })

  describe("citext filters", () => {
    it("should match `contains` in another case only with the insensitive mode", async () => {
      await createLink("Newsletter")

      const sensitive = await database.db.link.findMany({
        where: { domainId, slug: { contains: "NEWSL" } },
      })
      const insensitive = await database.db.link.findMany({
        where: { domainId, slug: { contains: "NEWSL", mode: "insensitive" } },
      })

      expect(sensitive).toEqual([])
      expect(insensitive.map(link => link.slug)).toEqual(["Newsletter"])
    })

    it("should match `startsWith` in another case only with the insensitive mode", async () => {
      await createLink("Webinar")

      const sensitive = await database.db.link.findMany({
        where: { domainId, slug: { startsWith: "WEBI" } },
      })
      const insensitive = await database.db.link.findMany({
        where: { domainId, slug: { startsWith: "WEBI", mode: "insensitive" } },
      })

      expect(sensitive).toEqual([])
      expect(insensitive.map(link => link.slug)).toEqual(["Webinar"])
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
})
