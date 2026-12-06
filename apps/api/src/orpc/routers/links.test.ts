import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { getZoneDayKey } from "@slype/core/time-zone"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { DAY_MS } from "@underpin/utils"
import { createTestApp } from "../../test-app"

interface LinkBody {
  id: string
  slug: string
  destination: string
  status: string
  hostname: string
  isSharedDomain: boolean
  clicks?: number
  dailyClicks?: number[]
  tags: { id: string; name: string }[]
}

interface LinkPage {
  items: LinkBody[]
  total: number
  page: number
  perPage: number
  pageCount: number
}

const DESTINATION = "https://acme.com/pricing"

describe.skipIf(skipWithoutPostgres)("links", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  /** A workspace with a domain and a key that has every scope. */
  async function createSetup() {
    const owner = await testApp.createOwner()
    const domain = await testApp.createDomain(owner.workspaceId)
    const key = await testApp.createKey(owner)

    return { ...owner, domain, key, path: `/workspaces/${owner.workspaceId}` }
  }

  type Setup = Awaited<ReturnType<typeof createSetup>>

  async function createLink({ key, path, domain }: Setup, body: Record<string, unknown> = {}) {
    const response = await testApp.rest<LinkBody>("POST", `${path}/links`, {
      key,
      body: { domainId: domain.id, destination: DESTINATION, ...body },
    })

    expect(response.status).toBe(201)

    return response.body
  }

  async function createTag({ key, path }: Setup, name: string) {
    const { body } = await testApp.rest<{ id: string }>("POST", `${path}/tags`, {
      key,
      body: { name },
    })

    return body
  }

  function getOutbox(hostname: string) {
    return testApp.db.outbox.findMany({ where: { hostname }, orderBy: { id: "asc" } })
  }

  describe("happy paths", () => {
    it("should let a script create, edit, tag, archive and list links with an API key", async () => {
      const setup = await createSetup()
      const { key, path } = setup
      const tag = await createTag(setup, "launch")

      const link = await createLink(setup, { slug: "pricing", notes: "Pricing" })
      const edited = await testApp.rest<LinkBody>("PATCH", `${path}/links/${link.id}`, {
        key,
        body: { destination: "https://acme.com/plans", notes: null },
      })
      const tagged = await testApp.rest<LinkBody>("PATCH", `${path}/links/${link.id}`, {
        key,
        body: { tagIds: [tag.id] },
      })
      const archived = await testApp.rest<LinkBody>("PATCH", `${path}/links/${link.id}`, {
        key,
        body: { status: "archived" },
      })
      const listed = await testApp.rest<LinkPage>("GET", `${path}/links?page=1`, { key })

      expect(edited.body).toMatchObject({ destination: "https://acme.com/plans", notes: null })
      expect(tagged.body.tags).toMatchObject([{ id: tag.id, name: "launch" }])
      expect(archived.body.status).toBe("archived")
      expect(listed.body.items).toMatchObject([
        { id: link.id, status: "archived", tags: [{ name: "launch" }] },
      ])
    })

    it("should generate a slug when none is given", async () => {
      const link = await createLink(await createSetup())

      expect(link.slug).toMatch(/^[a-z0-9]{7}$/)
    })

    it("should get a link and delete it", async () => {
      const setup = await createSetup()
      const link = await createLink(setup)
      const path = `${setup.path}/links/${link.id}`

      const fetched = await testApp.rest("GET", path, { key: setup.key })
      const deleted = await testApp.rest("DELETE", path, { key: setup.key })
      const missing = await testApp.rest("GET", path, { key: setup.key })

      expect(fetched.body).toMatchObject({ id: link.id, hostname: setup.domain.hostname })
      expect(deleted.status).toBe(204)
      expect(missing.status).toBe(404)
    })

    it("should work for a signed-in member over oRPC", async () => {
      const { cookie, workspaceId, domain } = await createSetup()

      const { status, body } = await testApp.call(
        "links/create",
        { workspaceId, domainId: domain.id, slug: "docs", destination: DESTINATION },
        cookie,
      )

      expect(status).toBe(200)
      expect(body.slug).toBe("docs")
    })

    it("should let a workspace create a link on a shared domain", async () => {
      const setup = await createSetup()
      const shared = await testApp.createDomain(null, true)

      const link = await createLink(setup, { domainId: shared.id })

      expect(link.hostname).toBe(shared.hostname)
    })

    it("should filter by status, domain, tag and search", async () => {
      const setup = await createSetup()
      const { key, path } = setup
      const otherDomain = await testApp.createDomain(setup.workspaceId)
      const tag = await createTag(setup, "launch")
      const tagged = await createLink(setup, { slug: "Spring-Sale", tagIds: [tag.id] })
      const elsewhere = await createLink(setup, {
        domainId: otherDomain.id,
        destination: "https://acme.com/careers",
      })
      const archived = await createLink(setup)
      await testApp.rest("PATCH", `${path}/links/${archived.id}`, {
        key,
        body: { status: "archived" },
      })

      async function getIds(query: string) {
        const { body } = await testApp.rest<LinkPage>("GET", `${path}/links?page=1&${query}`, {
          key,
        })

        return body.items.map(({ id }) => id)
      }

      expect(await getIds("status=archived")).toEqual([archived.id])
      expect(await getIds(`domainId=${otherDomain.id}`)).toEqual([elsewhere.id])
      expect(await getIds(`tagId=${tag.id}`)).toEqual([tagged.id])
      expect(await getIds("search=spring-sale")).toEqual([tagged.id])
      expect(await getIds("search=CAREERS")).toEqual([elsewhere.id])
    })
  })

  describe("click counts", () => {
    function recordClicks(setup: Setup, linkId: string | null, isBot: boolean, count: number) {
      return testApp.db.click.createMany({
        data: Array.from({ length: count }, () => ({
          linkId,
          domainId: setup.domain.id,
          isBot,
        })),
      })
    }

    async function listLinks({ key, path }: Setup, query = "") {
      const { body } = await testApp.rest<LinkPage>("GET", `${path}/links?page=1${query}`, { key })

      return body
    }

    it("should add imported clicks to human clicks and leave out bots", async () => {
      const setup = await createSetup()
      const link = await createLink(setup)

      await testApp.db.link.update({ where: { id: link.id }, data: { importedClicks: 100 } })
      await recordClicks(setup, link.id, false, 2)
      await recordClicks(setup, link.id, true, 5)

      const { items: links } = await listLinks(setup)

      expect(links[0]?.clicks).toBe(102)
    })

    it("should count each link on the page separately", async () => {
      const setup = await createSetup()
      const quiet = await createLink(setup)
      const busy = await createLink(setup)

      await recordClicks(setup, busy.id, false, 3)

      const { items: links } = await listLinks(setup)
      const clicksById = new Map(links.map(link => [link.id, link.clicks]))

      expect(clicksById.get(quiet.id)).toBe(0)
      expect(clicksById.get(busy.id)).toBe(3)
    })

    it("should not count root clicks toward any link", async () => {
      const setup = await createSetup()

      await createLink(setup)
      await recordClicks(setup, null, false, 4)

      const { items: links } = await listLinks(setup)

      expect(links[0]?.clicks).toBe(0)
    })

    it("should answer with an empty page when nothing matches", async () => {
      const setup = await createSetup()

      expect((await listLinks(setup)).items).toEqual([])
    })

    it("should say which links sit on a shared domain", async () => {
      const setup = await createSetup()
      const shared = await testApp.createDomain(null, true)

      await createLink(setup)
      await createLink(setup, { domainId: shared.id })

      const { items: links } = await listLinks(setup)

      expect(links.filter(link => link.isSharedDomain)).toHaveLength(1)
      expect(links).toHaveLength(2)
    })
  })

  describe("redirect cache", () => {
    async function createVerifiedSetup() {
      const setup = await createSetup()
      const domain = await testApp.db.domain.update({
        where: { id: setup.domain.id },
        data: { verificationStatus: "verified" },
      })

      return { ...setup, domain }
    }

    it("should serve a new destination right after an edit", async () => {
      const setup = await createVerifiedSetup()
      const link = await createLink(setup, { slug: "pricing" })
      const cached = await testApp.linkLookup.findLink(setup.domain, "pricing")

      await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { destination: "https://acme.com/plans" },
      })
      const fresh = await testApp.linkLookup.findLink(setup.domain, "pricing")

      expect(cached?.destination).toBe(DESTINATION)
      expect(fresh?.destination).toBe("https://acme.com/plans")
    })

    it("should drop the old and the new slug on a rename", async () => {
      const setup = await createVerifiedSetup()
      const link = await createLink(setup, { slug: "before" })
      await testApp.linkLookup.findLink(setup.domain, "before")
      await testApp.linkLookup.findLink(setup.domain, "after")

      await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { slug: "after" },
      })

      expect(await testApp.linkLookup.findLink(setup.domain, "before")).toBeNull()
      expect((await testApp.linkLookup.findLink(setup.domain, "after"))?.id).toBe(link.id)
    })

    it("should serve a new link whose slug was cached as missing", async () => {
      const setup = await createVerifiedSetup()
      await testApp.linkLookup.findLink(setup.domain, "fresh")

      const link = await createLink(setup, { slug: "fresh" })

      expect((await testApp.linkLookup.findLink(setup.domain, "fresh"))?.id).toBe(link.id)
    })

    it("should show an archived status right after archiving", async () => {
      const setup = await createVerifiedSetup()
      const link = await createLink(setup, { slug: "sale" })
      await testApp.linkLookup.findLink(setup.domain, "sale")

      await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { status: "archived" },
      })

      expect((await testApp.linkLookup.findLink(setup.domain, "sale"))?.status).toBe("archived")
    })

    it("should stop serving a deleted link", async () => {
      const setup = await createVerifiedSetup()
      const link = await createLink(setup, { slug: "gone" })
      await testApp.linkLookup.findLink(setup.domain, "gone")

      await testApp.rest("DELETE", `${setup.path}/links/${link.id}`, { key: setup.key })

      expect(await testApp.linkLookup.findLink(setup.domain, "gone")).toBeNull()
    })
  })

  describe("outbox", () => {
    it("should write an upsert row when a link is created", async () => {
      const setup = await createSetup()

      const link = await createLink(setup, { slug: "Pricing" })

      expect(await getOutbox(setup.domain.hostname)).toMatchObject([
        {
          action: "upsert",
          slug: "pricing",
          payload: { id: link.id, destination: DESTINATION, status: "active" },
          processedAt: null,
        },
      ])
    })

    it("should write a delete row for the old slug on a rename", async () => {
      const setup = await createSetup()
      const link = await createLink(setup, { slug: "before" })

      await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { slug: "after" },
      })
      const rows = await getOutbox(setup.domain.hostname)

      expect(rows.slice(1)).toMatchObject([
        { action: "delete", slug: "before", payload: null },
        { action: "upsert", slug: "after" },
      ])
    })

    it("should write no delete row when a rename only changes the case", async () => {
      const setup = await createSetup()
      const link = await createLink(setup, { slug: "pricing" })

      await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { slug: "Pricing" },
      })
      const rows = await getOutbox(setup.domain.hostname)

      expect(rows.map(({ action }) => action)).toEqual(["upsert", "upsert"])
    })

    it("should write a delete row when a link is deleted", async () => {
      const setup = await createSetup()
      const link = await createLink(setup, { slug: "gone" })

      await testApp.rest("DELETE", `${setup.path}/links/${link.id}`, { key: setup.key })
      const rows = await getOutbox(setup.domain.hostname)

      expect(rows.at(-1)).toMatchObject({ action: "delete", slug: "gone" })
    })

    it("should leave no link behind when the outbox write fails", async () => {
      const setup = await createSetup()
      const { db } = testApp
      await db.$executeRawUnsafe(`
        CREATE FUNCTION refuse_outbox() RETURNS trigger AS $$
        BEGIN
          IF NEW.hostname = '${setup.domain.hostname}' THEN
            RAISE EXCEPTION 'outbox refused';
          END IF;
          RETURN NEW;
        END
        $$ LANGUAGE plpgsql
      `)
      await db.$executeRawUnsafe(`
        CREATE TRIGGER refuse_outbox BEFORE INSERT ON "Outbox"
        FOR EACH ROW EXECUTE FUNCTION refuse_outbox()
      `)

      try {
        const { status } = await testApp.rest("POST", `${setup.path}/links`, {
          key: setup.key,
          body: { domainId: setup.domain.id, slug: "atomic", destination: DESTINATION },
        })

        expect(status).toBe(500)
        expect(await db.link.count({ where: { domainId: setup.domain.id } })).toBe(0)
      } finally {
        await db.$executeRawUnsafe(`DROP TRIGGER refuse_outbox ON "Outbox"`)
        await db.$executeRawUnsafe(`DROP FUNCTION refuse_outbox`)
      }
    })
  })

  describe("sad paths", () => {
    it("should answer 401 without credentials or with a wrong key", async () => {
      const { path } = await createSetup()

      const missing = await testApp.rest("GET", `${path}/links`)
      const wrong = await testApp.rest("GET", `${path}/links`, { key: "slype_wrong" })

      expect(missing.status).toBe(401)
      expect(wrong.status).toBe(401)
    })

    it("should not accept a session cookie on the REST API", async () => {
      const { cookie, path } = await createSetup()

      const { status } = await testApp.rest("GET", `${path}/links`, { cookie })

      expect(status).toBe(401)
    })

    it("should not fall back to the session when a sent key is wrong", async () => {
      const { cookie, workspaceId } = await createSetup()

      const response = await testApp.app.request("/api/rpc/links/list", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": "orpc",
          authorization: "Bearer slype_wrong",
          cookie,
        },
        body: JSON.stringify({ json: { workspaceId }, meta: [] }),
      })

      expect(response.status).toBe(401)
    })

    it("should answer 403 when a key names another workspace", async () => {
      const { key } = await createSetup()
      const other = await createSetup()
      const link = await createLink(other)

      const listed = await testApp.rest("GET", `${other.path}/links`, { key })
      const fetched = await testApp.rest("GET", `${other.path}/links/${link.id}`, { key })

      expect(listed.status).toBe(403)
      expect(fetched.status).toBe(403)
    })

    it("should answer 403 to a key without the scope", async () => {
      const setup = await createSetup()
      const readOnly = await testApp.createKey(setup, { scopes: ["links:read"] })
      const writeOnly = await testApp.createKey(setup, { scopes: ["links:write"] })
      const link = await createLink(setup)

      const created = await testApp.rest("POST", `${setup.path}/links`, {
        key: readOnly,
        body: { domainId: setup.domain.id, destination: DESTINATION },
      })
      const edited = await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: readOnly,
        body: { notes: "Changed" },
      })
      const deleted = await testApp.rest("DELETE", `${setup.path}/links/${link.id}`, {
        key: readOnly,
      })
      const listed = await testApp.rest("GET", `${setup.path}/links`, { key: writeOnly })

      expect(created.status).toBe(403)
      expect(edited.status).toBe(403)
      expect(deleted.status).toBe(403)
      expect(listed.status).toBe(403)
    })

    it("should answer 403 to a stranger's session", async () => {
      const { workspaceId } = await createSetup()
      const stranger = await testApp.createOwner()

      const { status } = await testApp.call("links/list", { workspaceId }, stranger.cookie)

      expect(status).toBe(403)
    })

    it("should answer 403 when creating a link on another workspace's domain", async () => {
      const setup = await createSetup()
      const other = await createSetup()

      const { status } = await testApp.rest("POST", `${setup.path}/links`, {
        key: setup.key,
        body: { domainId: other.domain.id, destination: DESTINATION },
      })

      expect(status).toBe(403)
      expect(await testApp.db.link.count({ where: { domainId: other.domain.id } })).toBe(0)
    })

    it("should answer 403 when assigning another workspace's tag", async () => {
      const setup = await createSetup()
      const other = await createSetup()
      const foreignTag = await createTag(other, "private")
      const link = await createLink(setup)

      const created = await testApp.rest("POST", `${setup.path}/links`, {
        key: setup.key,
        body: { domainId: setup.domain.id, destination: DESTINATION, tagIds: [foreignTag.id] },
      })
      const edited = await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { tagIds: [foreignTag.id] },
      })

      expect(created.status).toBe(403)
      expect(edited.status).toBe(403)
      expect(await testApp.db.linkTag.count({ where: { tagId: foreignTag.id } })).toBe(0)
    })

    it("should answer 404 for another workspace's link inside the caller's workspace", async () => {
      const setup = await createSetup()
      const other = await createSetup()
      const link = await createLink(other)
      const path = `${setup.path}/links/${link.id}`

      const fetched = await testApp.rest("GET", path, { key: setup.key })
      const edited = await testApp.rest("PATCH", path, {
        key: setup.key,
        body: { destination: "https://evil.example.com" },
      })
      const deleted = await testApp.rest("DELETE", path, { key: setup.key })
      const stored = await testApp.db.link.findUniqueOrThrow({ where: { id: link.id } })

      expect(fetched.status).toBe(404)
      expect(edited.status).toBe(404)
      expect(deleted.status).toBe(404)
      expect(stored.destination).toBe(DESTINATION)
    })

    it("should list none of another workspace's links on a shared domain", async () => {
      const setup = await createSetup()
      const other = await createSetup()
      const shared = await testApp.createDomain(null, true)
      await createLink(other, { domainId: shared.id })

      const { body } = await testApp.rest<LinkPage>(
        "GET",
        `${setup.path}/links?page=1&domainId=${shared.id}`,
        { key: setup.key },
      )

      expect(body.items).toEqual([])
    })

    it("should answer 409 for a taken slug in any case, on create and on rename", async () => {
      const setup = await createSetup()
      await createLink(setup, { slug: "pricing" })
      const other = await createLink(setup, { slug: "other" })

      const created = await testApp.rest("POST", `${setup.path}/links`, {
        key: setup.key,
        body: { domainId: setup.domain.id, slug: "PRICING", destination: DESTINATION },
      })
      const renamed = await testApp.rest("PATCH", `${setup.path}/links/${other.id}`, {
        key: setup.key,
        body: { slug: "Pricing" },
      })

      expect(created.status).toBe(409)
      expect(renamed.status).toBe(409)
    })

    it("should reject a destination that is not an http or https URL", async () => {
      const setup = await createSetup()
      const destinations = ["javascript:alert(1)", "ftp://acme.com/file", "not a url"]

      const statuses = await Promise.all(
        destinations.map(async destination => {
          const { status } = await testApp.rest("POST", `${setup.path}/links`, {
            key: setup.key,
            body: { domainId: setup.domain.id, destination },
          })

          return status
        }),
      )

      expect(statuses).toEqual([400, 400, 400])
    })

    it("should reject slugs the redirect handler could never match", async () => {
      const setup = await createSetup()
      const slugs = ["", "/leading", "trailing/", "a//b", "a/../b", ".", "with space", "a?b", "a#b"]

      const statuses = await Promise.all(
        slugs.map(async slug => {
          const { status } = await testApp.rest("POST", `${setup.path}/links`, {
            key: setup.key,
            body: { domainId: setup.domain.id, slug, destination: DESTINATION },
          })

          return status
        }),
      )

      expect(statuses).toEqual(slugs.map(() => 400))
    })

    it("should reject a NUL byte in notes as bad input", async () => {
      const setup = await createSetup()

      const { status } = await testApp.rest("POST", `${setup.path}/links`, {
        key: setup.key,
        body: { domainId: setup.domain.id, destination: DESTINATION, notes: "a\0b" },
      })

      expect(status).toBe(400)
    })

    it("should not let an owner set the blocked status", async () => {
      const setup = await createSetup()
      const link = await createLink(setup)

      const { status } = await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { status: "blocked" },
      })

      expect(status).toBe(400)
    })

    it("should refuse every write to a blocked link", async () => {
      const setup = await createSetup()
      const link = await createLink(setup)
      await testApp.db.link.update({ where: { id: link.id }, data: { status: "blocked" } })
      const path = `${setup.path}/links/${link.id}`

      const edited = await testApp.rest("PATCH", path, {
        key: setup.key,
        body: { status: "active" },
      })
      const deleted = await testApp.rest("DELETE", path, { key: setup.key })
      const stored = await testApp.db.link.findUniqueOrThrow({ where: { id: link.id } })

      expect(edited.status).toBe(403)
      expect(deleted.status).toBe(403)
      expect(stored.status).toBe("blocked")
    })
  })

  describe("concurrent writes", () => {
    /** Waits until a query on this database is stuck behind a lock. */
    async function waitForLockWait() {
      for (;;) {
        const [row] = await testApp.db.$queryRaw<{ waiting: boolean }[]>`
          SELECT count(*) > 0 AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
        `

        if (row?.waiting) {
          return
        }

        await Bun.sleep(10)
      }
    }

    it("should refuse an edit that overlaps a block", async () => {
      const setup = await createSetup()
      const link = await createLink(setup)

      const { pending } = await testApp.db.$transaction(async transaction => {
        await transaction.link.update({ where: { id: link.id }, data: { status: "blocked" } })

        const pending = testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
          key: setup.key,
          body: { status: "active", destination: "https://acme.com/plans" },
        })

        await waitForLockWait()

        return { pending }
      })
      const { status } = await pending
      const stored = await testApp.db.link.findUniqueOrThrow({ where: { id: link.id } })

      expect(status).toBe(403)
      expect(stored).toMatchObject({ status: "blocked", destination: DESTINATION })
    })

    it("should queue a delete for every slug that two overlapping renames leave", async () => {
      const setup = await createSetup()
      const link = await createLink(setup, { slug: "a" })
      const path = `${setup.path}/links/${link.id}`

      const responses = await Promise.all([
        testApp.rest("PATCH", path, { key: setup.key, body: { slug: "b" } }),
        testApp.rest("PATCH", path, { key: setup.key, body: { slug: "c" } }),
      ])
      const { slug } = await testApp.db.link.findUniqueOrThrow({ where: { id: link.id } })
      const rows = await getOutbox(setup.domain.hostname)
      const deleted = rows.filter(({ action }) => action === "delete").map(row => row.slug)

      expect(responses.map(({ status }) => status)).toEqual([200, 200])
      expect(deleted).toHaveLength(2)
      expect(new Set(deleted)).toEqual(new Set(["a", slug === "b" ? "c" : "b"]))
    })
  })

  describe("reserved slugs", () => {
    it("should reject `.well-known` as a first segment on every domain", async () => {
      const setup = await createSetup()
      const link = await createLink(setup)
      const slugs = [".well-known", ".well-known/acme-challenge/token", ".Well-Known/security.txt"]

      const created = await Promise.all(
        slugs.map(async slug => {
          const { status } = await testApp.rest("POST", `${setup.path}/links`, {
            key: setup.key,
            body: { domainId: setup.domain.id, slug, destination: DESTINATION },
          })

          return status
        }),
      )
      const renamed = await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { slug: ".well-known/acme-challenge/token" },
      })

      expect(created).toEqual([400, 400, 400])
      expect(renamed.status).toBe(400)
    })

    it("should allow `.well-known` as a later segment", async () => {
      const link = await createLink(await createSetup(), { slug: "docs/.well-known" })

      expect(link.slug).toBe("docs/.well-known")
    })

    it("should reject reserved slugs in any case on a shared domain", async () => {
      const setup = await createSetup()
      const shared = await testApp.createDomain(null, true)
      const slugs = ["robots.txt", "favicon.ico", "ROBOTS.TXT"]

      const statuses = await Promise.all(
        slugs.map(async slug => {
          const { status } = await testApp.rest("POST", `${setup.path}/links`, {
            key: setup.key,
            body: { domainId: shared.id, slug, destination: DESTINATION },
          })

          return status
        }),
      )

      expect(statuses).toEqual([400, 400, 400])
    })

    it("should allow those slugs on a workspace's own domain", async () => {
      const link = await createLink(await createSetup(), { slug: "robots.txt" })

      expect(link.slug).toBe("robots.txt")
    })
  })

  describe("shared domains", () => {
    async function createSharedLink(slug: string) {
      const setup = await createSetup()
      const shared = await testApp.createDomain(null, true)
      const link = await createLink(setup, { domainId: shared.id, slug })

      return { ...setup, shared, link, linkPath: `${setup.path}/links/${link.id}` }
    }

    it("should refuse to delete a link, so its slug is never reused", async () => {
      const { key, link, linkPath } = await createSharedLink("promo")

      const { status } = await testApp.rest("DELETE", linkPath, { key })

      expect(status).toBe(403)
      expect(await testApp.db.link.count({ where: { id: link.id } })).toBe(1)
    })

    it("should refuse a slug change", async () => {
      const { key, link, linkPath } = await createSharedLink("promo")

      const { status } = await testApp.rest("PATCH", linkPath, { key, body: { slug: "offer" } })
      const stored = await testApp.db.link.findUniqueOrThrow({ where: { id: link.id } })

      expect(status).toBe(403)
      expect(stored.slug).toBe("promo")
    })

    it("should allow other edits, including the same slug in another case", async () => {
      const { key, linkPath } = await createSharedLink("promo")

      const { status, body } = await testApp.rest<LinkBody>("PATCH", linkPath, {
        key,
        body: { slug: "Promo", destination: "https://acme.com/plans" },
      })

      expect(status).toBe(200)
      expect(body).toMatchObject({ slug: "Promo", destination: "https://acme.com/plans" })
    })

    it("should keep an archived link's slug from another workspace", async () => {
      const { key, linkPath, shared } = await createSharedLink("promo")
      const other = await createSetup()

      const archived = await testApp.rest("PATCH", linkPath, {
        key,
        body: { status: "archived" },
      })
      const created = await testApp.rest("POST", `${other.path}/links`, {
        key: other.key,
        body: { domainId: shared.id, slug: "promo", destination: DESTINATION },
      })

      expect(archived.status).toBe(200)
      expect(created.status).toBe(409)
    })
  })

  describe("tags deleted during a write", () => {
    /** Deletes a tag in the middle of a write to the slug, after the tag check has passed. */
    async function deleteTagDuringWrite(tagId: string, slug: string, write: () => Promise<void>) {
      const { db } = testApp

      await db.$executeRawUnsafe(`
        CREATE FUNCTION delete_tag() RETURNS trigger AS $$
        BEGIN
          IF NEW.slug = '${slug}' THEN
            DELETE FROM "Tag" WHERE id = '${tagId}';
          END IF;
          RETURN NEW;
        END
        $$ LANGUAGE plpgsql
      `)
      await db.$executeRawUnsafe(`
        CREATE TRIGGER delete_tag BEFORE INSERT OR UPDATE ON "Link"
        FOR EACH ROW EXECUTE FUNCTION delete_tag()
      `)

      try {
        await write()
      } finally {
        await db.$executeRawUnsafe(`DROP TRIGGER delete_tag ON "Link"`)
        await db.$executeRawUnsafe(`DROP FUNCTION delete_tag`)
      }
    }

    it("should answer 403 on create and save nothing", async () => {
      const setup = await createSetup()
      const tag = await createTag(setup, "launch")

      await deleteTagDuringWrite(tag.id, "racing", async () => {
        const { status } = await testApp.rest("POST", `${setup.path}/links`, {
          key: setup.key,
          body: {
            domainId: setup.domain.id,
            slug: "racing",
            destination: DESTINATION,
            tagIds: [tag.id],
          },
        })

        expect(status).toBe(403)
      })

      expect(await testApp.db.link.count({ where: { domainId: setup.domain.id } })).toBe(0)
    })

    it("should answer 403 on update and keep the link as it was", async () => {
      const setup = await createSetup()
      const tag = await createTag(setup, "launch")
      const link = await createLink(setup, { slug: "racing" })

      await deleteTagDuringWrite(tag.id, "racing", async () => {
        const { status } = await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
          key: setup.key,
          body: { notes: "Changed", tagIds: [tag.id] },
        })

        expect(status).toBe(403)
      })

      const stored = await testApp.db.link.findUniqueOrThrow({ where: { id: link.id } })

      expect(stored.notes).toBeNull()
    })
  })

  describe("search", () => {
    async function search(setup: Setup, term: string) {
      const { body } = await testApp.rest<LinkPage>(
        "GET",
        `${setup.path}/links?page=1&search=${encodeURIComponent(term)}`,
        { key: setup.key },
      )

      return body.items.map(({ destination }) => destination)
    }

    it("should treat `%`, `_` and a backslash as plain characters", async () => {
      const setup = await createSetup()
      const percent = "https://acme.com/100%25-off"
      const underscore = "https://acme.com/snake_case"
      const backslash = "https://acme.com/?path=C:\\temp"

      await createLink(setup, { destination: percent })
      await createLink(setup, { destination: "https://acme.com/100-dollars" })
      await createLink(setup, { destination: underscore })
      await createLink(setup, { destination: "https://acme.com/snakeXcase" })
      await createLink(setup, { destination: backslash })

      expect(await search(setup, "100%")).toEqual([percent])
      expect(await search(setup, "snake_case")).toEqual([underscore])
      expect(await search(setup, "C:\\temp")).toEqual([backslash])
    })
  })

  describe("sort", () => {
    async function listSlugs({ key, path }: Setup, query: string) {
      const { body } = await testApp.rest<LinkPage>("GET", `${path}/links?${query}`, { key })

      return body.items.map(link => link.slug)
    }

    function recordClicks(setup: Setup, linkId: string, count: number) {
      return testApp.db.click.createMany({
        data: Array.from({ length: count }, () => ({ linkId, domainId: setup.domain.id })),
      })
    }

    it("should list the newest link first by default", async () => {
      const setup = await createSetup()

      await createLink(setup, { slug: "first" })
      await createLink(setup, { slug: "second" })

      expect(await listSlugs(setup, "")).toEqual(["second", "first"])
      expect(await listSlugs(setup, "sort=createdAt&order=asc")).toEqual(["first", "second"])
    })

    it("should sort by the short link", async () => {
      const setup = await createSetup()

      await createLink(setup, { slug: "beta" })
      await createLink(setup, { slug: "alpha" })
      await createLink(setup, { slug: "gamma" })

      expect(await listSlugs(setup, "sort=link&order=asc")).toEqual(["alpha", "beta", "gamma"])
      expect(await listSlugs(setup, "sort=link")).toEqual(["gamma", "beta", "alpha"])
    })

    it("should sort by clicks, counting imported clicks and leaving out bots", async () => {
      const setup = await createSetup()
      const imported = await createLink(setup, { slug: "imported" })
      const clicked = await createLink(setup, { slug: "clicked" })
      const bots = await createLink(setup, { slug: "bots" })

      await testApp.db.link.update({ where: { id: imported.id }, data: { importedClicks: 2 } })
      await recordClicks(setup, clicked.id, 3)
      await testApp.db.click.createMany({
        data: Array.from({ length: 5 }, () => ({
          linkId: bots.id,
          domainId: setup.domain.id,
          isBot: true,
        })),
      })

      expect(await listSlugs(setup, "sort=clicks")).toEqual(["clicked", "imported", "bots"])
      expect(await listSlugs(setup, "sort=clicks&order=asc")).toEqual([
        "bots",
        "imported",
        "clicked",
      ])
    })

    it("should page and filter a list sorted by clicks", async () => {
      const setup = await createSetup()
      const links = []

      for (const slug of ["one", "two", "three"]) {
        links.push(await createLink(setup, { slug }))
      }

      for (const [index, link] of links.entries()) {
        await recordClicks(setup, link.id, index + 1)
      }

      expect(await listSlugs(setup, "sort=clicks&page=1&perPage=2")).toEqual(["three", "two"])
      expect(await listSlugs(setup, "sort=clicks&page=2&perPage=2")).toEqual(["one"])

      await testApp.db.link.update({ where: { id: links[2]?.id }, data: { status: "archived" } })

      expect(await listSlugs(setup, "sort=clicks&status=active")).toEqual(["two", "one"])
    })

    it("should refuse a column it does not sort by", async () => {
      const { key, path } = await createSetup()
      const { status } = await testApp.rest("GET", `${path}/links?sort=destination`, { key })

      expect(status).toBe(400)
    })
  })

  describe("destination credentials", () => {
    it("should reject a URL with a username or password", async () => {
      const setup = await createSetup()
      const destinations = [
        "https://user:pw@evil.example.com/",
        "https://user@evil.example.com/",
        "https://:pw@evil.example.com/",
      ]

      const statuses = await Promise.all(
        destinations.map(async destination => {
          const { status } = await testApp.rest("POST", `${setup.path}/links`, {
            key: setup.key,
            body: { domainId: setup.domain.id, destination },
          })

          return status
        }),
      )

      expect(statuses).toEqual([400, 400, 400])
    })
  })

  describe("REST errors", () => {
    it("should answer an unknown path with the same JSON shape as other errors", async () => {
      const { key, path } = await createSetup()

      const unknown = await testApp.rest("GET", "/unknown", { key })
      const missing = await testApp.rest(
        "GET",
        `${path}/links/019a0000-0000-7000-8000-000000000000`,
        { key },
      )

      expect(unknown.status).toBe(404)
      expect(unknown.body).toMatchObject({ code: "NOT_FOUND", status: 404 })
      expect(new Set(Object.keys(unknown.body))).toEqual(new Set(Object.keys(missing.body)))
    })

    it("should name only the API key in a 401", async () => {
      const { path } = await createSetup()

      const { status, body } = await testApp.rest("GET", `${path}/links`)

      expect(status).toBe(401)
      expect(body.message).toBe("Send an API key in the Authorization header.")
    })
  })

  describe("daily clicks", () => {
    function daysAgo(days: number) {
      return new Date(Date.now() - days * DAY_MS)
    }

    function addClicks(
      link: LinkBody,
      domainId: string,
      clickedAt: Date,
      count = 1,
      isBot = false,
    ) {
      return testApp.db.click.createMany({
        data: Array.from({ length: count }, () => ({
          linkId: link.id,
          domainId,
          clickedAt,
          isBot,
        })),
      })
    }

    async function listLinks({ key, path }: Pick<Setup, "key" | "path">) {
      const { body } = await testApp.rest<LinkPage>("GET", `${path}/links?page=1`, { key })

      return body.items
    }

    it("should count each of the last 30 days, ending today", async () => {
      const setup = await createSetup()
      const link = await createLink(setup)

      await addClicks(link, setup.domain.id, daysAgo(0), 3)
      await addClicks(link, setup.domain.id, daysAgo(1), 2)
      await addClicks(link, setup.domain.id, daysAgo(29), 1)

      const [listed] = await listLinks(setup)

      expect(listed?.dailyClicks).toHaveLength(30)
      expect(listed?.dailyClicks?.at(-1)).toBe(3)
      expect(listed?.dailyClicks?.at(-2)).toBe(2)
      expect(listed?.dailyClicks?.at(0)).toBe(1)
    })

    it("should give a link with no clicks 30 zeros", async () => {
      const setup = await createSetup()

      await createLink(setup)

      const [listed] = await listLinks(setup)

      expect(listed?.dailyClicks).toEqual(Array<number>(30).fill(0))
    })

    it("should leave out bots, older clicks and clicks dated after today", async () => {
      const setup = await createSetup()
      const link = await createLink(setup)

      await addClicks(link, setup.domain.id, daysAgo(0), 4, true)
      await addClicks(link, setup.domain.id, daysAgo(31), 5)
      await addClicks(link, setup.domain.id, daysAgo(-2), 6)

      const [listed] = await listLinks(setup)

      expect(listed?.dailyClicks).toEqual(Array<number>(30).fill(0))
    })

    it("should keep each link's days apart", async () => {
      const setup = await createSetup()
      const first = await createLink(setup)
      const second = await createLink(setup)

      await addClicks(first, setup.domain.id, daysAgo(0), 2)
      await addClicks(second, setup.domain.id, daysAgo(0), 7)

      const links = await listLinks(setup)

      expect(links.find(({ id }) => id === first.id)?.dailyClicks?.at(-1)).toBe(2)
      expect(links.find(({ id }) => id === second.id)?.dailyClicks?.at(-1)).toBe(7)
    })

    it("should show another workspace's clicks to neither side", async () => {
      const setup = await createSetup()
      const other = await createSetup()
      const link = await createLink(setup)
      const foreign = await createLink(other)

      await addClicks(link, setup.domain.id, daysAgo(0), 1)
      await addClicks(foreign, other.domain.id, daysAgo(0), 9)

      const [listed] = await listLinks(setup)
      const [otherListed] = await listLinks(other)

      expect(listed?.dailyClicks?.at(-1)).toBe(1)
      expect(otherListed?.dailyClicks?.at(-1)).toBe(9)
    })

    it("should stay inside a key's domain limit", async () => {
      const setup = await createSetup()
      const otherDomain = await testApp.createDomain(setup.workspaceId)
      const limitedKey = await testApp.createKey(setup, { domainId: setup.domain.id })
      const inside = await createLink(setup)
      const outside = await createLink(setup, { domainId: otherDomain.id })

      await addClicks(inside, setup.domain.id, daysAgo(0), 1)
      await addClicks(outside, otherDomain.id, daysAgo(0), 8)

      const links = await listLinks({ key: limitedKey, path: setup.path })

      expect(links.map(({ id }) => id)).toEqual([inside.id])
      expect(links[0]?.dailyClicks?.at(-1)).toBe(1)
    })

    it("should start at the day of the workspace's first click", async () => {
      const setup = await createSetup()
      const first = await createLink(setup)
      const second = await createLink(setup)

      await addClicks(first, setup.domain.id, daysAgo(3), 2)
      await addClicks(second, setup.domain.id, daysAgo(0), 5)

      const links = await listLinks(setup)

      expect(links.find(({ id }) => id === first.id)?.dailyClicks).toEqual([2, 0, 0, 0])
      expect(links.find(({ id }) => id === second.id)?.dailyClicks).toEqual([0, 0, 0, 5])
    })

    it("should split days at midnight in the workspace's zone", async () => {
      const setup = await createSetup()
      const link = await createLink(setup)
      // Kiritimati runs 14 hours ahead of UTC all year, so its midnight is 10:00 UTC the day before.
      const timeZone = "Pacific/Kiritimati"
      const midnight = new Date(`${getZoneDayKey(Date.now(), timeZone)}T00:00:00+14:00`)

      await testApp.db.workspace.update({
        where: { id: setup.workspaceId },
        data: { timezone: timeZone },
      })
      await addClicks(link, setup.domain.id, new Date(midnight.getTime() - 1), 1)
      await addClicks(link, setup.domain.id, midnight, 1)

      const [listed] = await listLinks(setup)

      expect(listed?.dailyClicks).toEqual([1, 1])
    })

    it("should keep at least 2 days when the first click is today", async () => {
      const setup = await createSetup()
      const link = await createLink(setup)

      await addClicks(link, setup.domain.id, daysAgo(0), 1)

      const [listed] = await listLinks(setup)

      expect(listed?.dailyClicks).toEqual([0, 1])
    })

    it("should start from neither bots nor another workspace's clicks", async () => {
      const setup = await createSetup()
      const other = await createSetup()
      const link = await createLink(setup)
      const foreign = await createLink(other)

      await addClicks(link, setup.domain.id, daysAgo(10), 1, true)
      await addClicks(foreign, other.domain.id, daysAgo(10), 1)
      await addClicks(link, setup.domain.id, daysAgo(2), 1)

      const [listed] = await listLinks(setup)

      expect(listed?.dailyClicks).toEqual([1, 0, 0])
    })

    it("should start from a domain-limited key's own domain", async () => {
      const setup = await createSetup()
      const otherDomain = await testApp.createDomain(setup.workspaceId)
      const limitedKey = await testApp.createKey(setup, { domainId: setup.domain.id })
      const inside = await createLink(setup)
      const outside = await createLink(setup, { domainId: otherDomain.id })

      await addClicks(outside, otherDomain.id, daysAgo(10), 1)
      await addClicks(inside, setup.domain.id, daysAgo(1), 1)

      const [listed] = await listLinks({ key: limitedKey, path: setup.path })

      expect(listed?.dailyClicks).toEqual([1, 0])
    })

    it("should hold only the page it lists", async () => {
      const setup = await createSetup()

      await createLink(setup)
      await createLink(setup)

      const { body } = await testApp.rest<LinkPage>("GET", `${setup.path}/links?perPage=1`, {
        key: setup.key,
      })

      expect(body.items).toHaveLength(1)
      expect(body.items[0]?.dailyClicks).toHaveLength(30)
    })
  })

  describe("domain-limited keys", () => {
    async function createLimitedSetup() {
      const setup = await createSetup()
      const otherDomain = await testApp.createDomain(setup.workspaceId)
      const limitedKey = await testApp.createKey(setup, { domainId: setup.domain.id })
      const inside = await createLink(setup)
      const outside = await createLink(setup, { domainId: otherDomain.id })

      return { ...setup, otherDomain, limitedKey, inside, outside }
    }

    it("should work on its own domain", async () => {
      const { limitedKey, domain, path, inside } = await createLimitedSetup()

      const created = await testApp.rest("POST", `${path}/links`, {
        key: limitedKey,
        body: { domainId: domain.id, destination: DESTINATION },
      })
      const edited = await testApp.rest("PATCH", `${path}/links/${inside.id}`, {
        key: limitedKey,
        body: { notes: "Changed" },
      })

      expect(created.status).toBe(201)
      expect(edited.status).toBe(200)
    })

    it("should answer 403 on every operation on another domain", async () => {
      const { limitedKey: key, otherDomain, path, outside } = await createLimitedSetup()
      const linkPath = `${path}/links/${outside.id}`

      const created = await testApp.rest("POST", `${path}/links`, {
        key,
        body: { domainId: otherDomain.id, destination: DESTINATION },
      })
      const fetched = await testApp.rest("GET", linkPath, { key })
      const edited = await testApp.rest("PATCH", linkPath, { key, body: { notes: "Changed" } })
      const deleted = await testApp.rest("DELETE", linkPath, { key })
      const listed = await testApp.rest("GET", `${path}/links?domainId=${otherDomain.id}`, { key })

      expect(created.status).toBe(403)
      expect(fetched.status).toBe(403)
      expect(edited.status).toBe(403)
      expect(deleted.status).toBe(403)
      expect(listed.status).toBe(403)
    })

    it("should list only its own domain when no filter is given", async () => {
      const { limitedKey: key, path, inside } = await createLimitedSetup()

      const { body } = await testApp.rest<LinkPage>("GET", `${path}/links?page=1`, { key })

      expect(body.items.map(({ id }) => id)).toEqual([inside.id])
    })
  })

  describe("edge cases", () => {
    it("should page through links, newest first, with the count", async () => {
      const setup = await createSetup()
      const { key, path } = setup
      const first = await createLink(setup)
      const second = await createLink(setup)
      const third = await createLink(setup)

      const page = await testApp.rest<LinkPage>("GET", `${path}/links?perPage=2`, { key })
      const next = await testApp.rest<LinkPage>("GET", `${path}/links?perPage=2&page=2`, { key })

      expect(page.body.items.map(({ id }) => id)).toEqual([third.id, second.id])
      expect(next.body.items.map(({ id }) => id)).toEqual([first.id])
      expect(page.body).toMatchObject({ total: 3, page: 1, perPage: 2, pageCount: 2 })
      expect(next.body).toMatchObject({ total: 3, page: 2, perPage: 2, pageCount: 2 })
    })

    it("should count only the links the filters match", async () => {
      const setup = await createSetup()
      const { key, path } = setup

      await createLink(setup, { slug: "match-one" })
      await createLink(setup, { slug: "match-two" })
      await createLink(setup, { slug: "other" })

      const { body } = await testApp.rest<LinkPage>("GET", `${path}/links?page=1&search=match`, {
        key,
      })

      expect(body.items).toHaveLength(2)
      expect(body).toMatchObject({ total: 2, pageCount: 1 })
    })

    it("should answer a page past the end with no rows and the real count", async () => {
      const setup = await createSetup()

      await createLink(setup)

      const { body } = await testApp.rest<LinkPage>("GET", `${setup.path}/links?page=5`, {
        key: setup.key,
      })

      expect(body.items).toEqual([])
      expect(body).toMatchObject({ total: 1, page: 5, perPage: 25, pageCount: 1 })
    })

    it("should answer one empty page for a workspace with no links", async () => {
      const { key, path } = await createSetup()

      const { body } = await testApp.rest<LinkPage>("GET", `${path}/links?page=1`, { key })

      expect(body).toEqual({ items: [], total: 0, page: 1, perPage: 25, pageCount: 1 })
    })

    it("should answer the first page to a request with no paging fields", async () => {
      const setup = await createSetup()
      const link = await createLink(setup)

      const { body } = await testApp.rest<LinkPage>("GET", `${setup.path}/links`, {
        key: setup.key,
      })

      expect(body).toEqual({
        items: [expect.objectContaining({ id: link.id })],
        total: 1,
        page: 1,
        perPage: 25,
        pageCount: 1,
      })
    })

    it("should reject a page size above the limit", async () => {
      const { key, path } = await createSetup()

      const { status } = await testApp.rest("GET", `${path}/links?perPage=101`, { key })

      expect(status).toBe(400)
    })

    it("should keep the tags when an edit leaves them out and clear them on an empty list", async () => {
      const setup = await createSetup()
      const tag = await createTag(setup, "launch")
      const link = await createLink(setup, { tagIds: [tag.id, tag.id] })
      const path = `${setup.path}/links/${link.id}`

      const kept = await testApp.rest<LinkBody>("PATCH", path, {
        key: setup.key,
        body: { notes: "Changed" },
      })
      const cleared = await testApp.rest<LinkBody>("PATCH", path, {
        key: setup.key,
        body: { tagIds: [] },
      })

      expect(link.tags).toHaveLength(1)
      expect(kept.body.tags).toHaveLength(1)
      expect(cleared.body.tags).toEqual([])
    })

    it("should keep a slug's case and allow an inner slash", async () => {
      const link = await createLink(await createSetup(), { slug: "Docs/Getting-Started" })

      expect(link.slug).toBe("Docs/Getting-Started")
    })
  })
})
