import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test"
import { createTestDatabase, skipWithoutPostgres } from "@slype/database/test-database"
import { runRedirectContract } from "../contract"
import { createRedirectHandler } from "../handler"
import type { ClickEvent } from "../types"
import { createPostgresClickStorage } from "./click-storage"
import { createPostgresLinkLookup } from "./link-lookup"

type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>

function createClickEvent(domainId: string, overrides?: Partial<ClickEvent>): ClickEvent {
  return {
    linkId: null,
    domainId,
    clickedAt: new Date("2026-11-06T12:30:15.250Z"),
    country: null,
    device: null,
    browser: null,
    referrer: null,
    isBot: false,
    ...overrides,
  }
}

async function seedWorkspace(database: TestDatabase, hostname: string) {
  const workspace = await database.db.workspace.create({
    data: { name: "Acme", slug: crypto.randomUUID() },
  })
  const domain = await database.db.domain.create({
    data: { workspaceId: workspace.id, hostname, verificationStatus: "verified" },
  })

  return { workspace, domain }
}

describe.skipIf(skipWithoutPostgres)("Postgres adapters", () => {
  describe("contract", () => {
    runRedirectContract(async () => {
      const database = await createTestDatabase()
      const { db } = database
      const { id: workspaceId } = await db.workspace.create({
        data: { name: "Contract", slug: "contract" },
      })
      const clickStorage = createPostgresClickStorage(db)

      return {
        linkLookup: createPostgresLinkLookup(db),
        clickStorage,

        async createDomain(input) {
          const domain = await db.domain.create({ data: { workspaceId, ...input } })
          const { id, hostname, verificationStatus, rootUrl, notFoundUrl } = domain

          return { id, hostname, verificationStatus, rootUrl, notFoundUrl }
        },

        async createLink({ domain, ...input }) {
          const link = await db.link.create({
            data: { workspaceId, domainId: domain.id, ...input },
          })

          return { id: link.id, destination: link.destination, status: link.status }
        },

        async deleteLink(link) {
          await db.link.delete({ where: { id: link.id } })
        },

        async deleteDomain(domain) {
          await db.domain.delete({ where: { id: domain.id } })
        },

        settleClicks: () => clickStorage.flush(),

        async listClicks(domainId) {
          const clicks = await db.click.findMany({
            where: { domainId },
            orderBy: { clickedAt: "asc" },
          })

          return clicks.map(({ id: _id, ...click }) => click)
        },

        async close() {
          await clickStorage.close()
          await database.drop()
        },
      }
    })
  })

  describe("createPostgresLinkLookup", () => {
    let database: TestDatabase
    let workspaceId: string
    let domainId: string

    beforeAll(async () => {
      database = await createTestDatabase()
      const { workspace, domain } = await seedWorkspace(database, "go.acme.com")
      workspaceId = workspace.id
      domainId = domain.id
    }, 60_000)

    afterAll(async () => {
      await database?.drop()
    })

    async function createLink(slug: string) {
      return database.db.link.create({
        data: { workspaceId, domainId, slug, destination: "https://acme.com/old" },
      })
    }

    async function findCachedDomain(linkLookup: ReturnType<typeof createPostgresLinkLookup>) {
      const domain = await linkLookup.findDomain("go.acme.com")

      if (!domain) {
        throw new Error("The seeded domain is missing")
      }

      return domain
    }

    it("should answer from the cache until the link is invalidated", async () => {
      const linkLookup = createPostgresLinkLookup(database.db)
      const domain = await findCachedDomain(linkLookup)
      const link = await createLink("Edited")
      await linkLookup.findLink(domain, "edited")

      await database.db.link.update({
        where: { id: link.id },
        data: { destination: "https://acme.com/new" },
      })
      const cached = await linkLookup.findLink(domain, "edited")
      linkLookup.invalidateLink(domainId, "EDITED")
      const fresh = await linkLookup.findLink(domain, "edited")

      expect(cached?.destination).toBe("https://acme.com/old")
      expect(fresh?.destination).toBe("https://acme.com/new")
    })

    it("should share one cache entry across slug cases", async () => {
      const linkLookup = createPostgresLinkLookup(database.db)
      const domain = await findCachedDomain(linkLookup)
      const link = await createLink("Shared")
      await linkLookup.findLink(domain, "SHARED")

      await database.db.link.delete({ where: { id: link.id } })

      expect((await linkLookup.findLink(domain, "shared"))?.id).toBe(link.id)
    })

    it("should see a new link once a cached miss is invalidated", async () => {
      const linkLookup = createPostgresLinkLookup(database.db)
      const domain = await findCachedDomain(linkLookup)
      await linkLookup.findLink(domain, "created-later")

      const link = await createLink("created-later")
      linkLookup.invalidateLink(domainId, "created-later")

      expect((await linkLookup.findLink(domain, "created-later"))?.id).toBe(link.id)
    })

    it("should drop a cached domain when it is invalidated", async () => {
      const linkLookup = createPostgresLinkLookup(database.db)
      await linkLookup.findDomain("go.acme.com")

      await database.db.domain.update({
        where: { id: domainId },
        data: { rootUrl: "https://acme.com/home" },
      })
      linkLookup.invalidateDomain("GO.ACME.COM")

      expect((await linkLookup.findDomain("go.acme.com"))?.rootUrl).toBe("https://acme.com/home")
    })
  })

  describe("when the database goes down", () => {
    it("should serve cached links and answer 503 for the rest", async () => {
      const database = await createTestDatabase()
      const consoleError = spyOn(console, "error").mockImplementation(() => {})
      const { workspace, domain } = await seedWorkspace(database, "go.acme.com")
      await database.db.link.create({
        data: {
          workspaceId: workspace.id,
          domainId: domain.id,
          slug: "cached",
          destination: "https://acme.com/cached",
        },
      })
      // A TTL of 0 makes every entry expired, so this proves the fallback and not the fresh path.
      const linkLookup = createPostgresLinkLookup(database.db, { ttlMs: 0 })
      const handleRedirect = createRedirectHandler({ linkLookup, clickStorage: { record() {} } })
      await handleRedirect(new Request("https://go.acme.com/cached"))

      await database.drop()

      const cached = await handleRedirect(new Request("https://go.acme.com/cached"))
      const uncached = await handleRedirect(new Request("https://go.acme.com/uncached"))
      consoleError.mockRestore()

      expect(cached.status).toBe(302)
      expect(uncached.status).toBe(503)
    }, 60_000)
  })

  describe("when the database hangs", () => {
    it("should serve an expired cached link and answer 503 for the rest", async () => {
      const database = await createTestDatabase()
      const consoleError = spyOn(console, "error").mockImplementation(() => {})
      const { workspace, domain } = await seedWorkspace(database, "go.acme.com")
      await database.db.link.create({
        data: {
          workspaceId: workspace.id,
          domainId: domain.id,
          slug: "cached",
          destination: "https://acme.com/cached",
        },
      })
      const linkLookup = createPostgresLinkLookup(database.db, { ttlMs: 0, loadTimeoutMs: 100 })
      const handleRedirect = createRedirectHandler({ linkLookup, clickStorage: { record() {} } })
      await handleRedirect(new Request("https://go.acme.com/cached"))

      const [cached, uncached] = await database.db.$transaction(async transaction => {
        await transaction.$executeRaw`LOCK TABLE "Link" IN ACCESS EXCLUSIVE MODE`

        return Promise.all([
          handleRedirect(new Request("https://go.acme.com/cached")),
          handleRedirect(new Request("https://go.acme.com/uncached")),
        ])
      })
      consoleError.mockRestore()
      await database.drop()

      expect(cached.status).toBe(302)
      expect(uncached.status).toBe(503)
    }, 60_000)
  })

  describe("createPostgresClickStorage", () => {
    let database: TestDatabase
    let workspaceId: string

    beforeAll(async () => {
      database = await createTestDatabase()
      const { workspace } = await seedWorkspace(database, "go.acme.com")
      workspaceId = workspace.id
    }, 60_000)

    afterAll(async () => {
      await database?.drop()
    })

    async function createScopedDomain() {
      const domain = await database.db.domain.create({
        data: {
          workspaceId,
          hostname: `${crypto.randomUUID()}.acme.com`,
          verificationStatus: "verified",
        },
      })

      return domain.id
    }

    function countClicks(scopedDomainId: string) {
      return database.db.click.count({ where: { domainId: scopedDomainId } })
    }

    /** Polls until the domain has `count` clicks, and fails after 3 seconds. */
    async function waitForClicks(scopedDomainId: string, count: number) {
      const deadline = Date.now() + 3000

      while ((await countClicks(scopedDomainId)) !== count) {
        if (Date.now() > deadline) {
          throw new Error(`Expected ${count} clicks within 3 seconds`)
        }

        await Bun.sleep(10)
      }
    }

    describe("happy paths", () => {
      it("should flush on its timer", async () => {
        const scopedDomainId = await createScopedDomain()
        const storage = createPostgresClickStorage(database.db, { flushIntervalMs: 500 })

        storage.record(createClickEvent(scopedDomainId))

        expect(await countClicks(scopedDomainId)).toBe(0)
        await waitForClicks(scopedDomainId, 1)
      })

      it("should flush as soon as a batch is full", async () => {
        const scopedDomainId = await createScopedDomain()
        const storage = createPostgresClickStorage(database.db, {
          batchSize: 2,
          flushIntervalMs: 60_000,
        })

        storage.record(createClickEvent(scopedDomainId))
        storage.record(createClickEvent(scopedDomainId))
        await storage.flush()

        expect(await countClicks(scopedDomainId)).toBe(2)
      })

      it("should save more clicks than one batch holds", async () => {
        const scopedDomainId = await createScopedDomain()
        const storage = createPostgresClickStorage(database.db, { batchSize: 2 })

        for (const _ of [1, 2, 3, 4, 5]) {
          storage.record(createClickEvent(scopedDomainId))
        }
        await storage.close()

        expect(await countClicks(scopedDomainId)).toBe(5)
      })
    })

    describe("edge cases", () => {
      it("should keep flushing on its timer after a slow flush", async () => {
        const scopedDomainId = await createScopedDomain()
        const storage = createPostgresClickStorage(database.db, { flushIntervalMs: 20 })

        await database.db.$transaction(async transaction => {
          await transaction.$executeRaw`LOCK TABLE "Click" IN ACCESS EXCLUSIVE MODE`

          // The first timer starts a flush that blocks on the lock. The second fires during it.
          storage.record(createClickEvent(scopedDomainId))
          await Bun.sleep(50)
          storage.record(createClickEvent(scopedDomainId))
          await Bun.sleep(50)
        })
        await waitForClicks(scopedDomainId, 2)

        storage.record(createClickEvent(scopedDomainId))

        await waitForClicks(scopedDomainId, 3)
      })

      it("should keep clicks recorded during a flush", async () => {
        const scopedDomainId = await createScopedDomain()
        const storage = createPostgresClickStorage(database.db)

        storage.record(createClickEvent(scopedDomainId))
        const flush = storage.flush()
        storage.record(createClickEvent(scopedDomainId))
        await flush
        await storage.flush()

        expect(await countClicks(scopedDomainId)).toBe(2)
      })

      it("should keep the good rows when Postgres rejects one", async () => {
        const consoleError = spyOn(console, "error").mockImplementation(() => {})
        const scopedDomainId = await createScopedDomain()
        const storage = createPostgresClickStorage(database.db)

        storage.record(createClickEvent(scopedDomainId, { country: "Poland" }))
        storage.record(createClickEvent(scopedDomainId, { country: "PL" }))
        await storage.flush()
        consoleError.mockRestore()

        expect(await countClicks(scopedDomainId)).toBe(1)
      })

      it("should store the exact click time in UTC", async () => {
        const scopedDomainId = await createScopedDomain()
        const storage = createPostgresClickStorage(database.db)

        storage.record(createClickEvent(scopedDomainId))
        await storage.flush()
        const click = await database.db.click.findFirst({ where: { domainId: scopedDomainId } })

        expect(click?.clickedAt).toEqual(new Date("2026-11-06T12:30:15.250Z"))
      })
    })

    describe("a click never delays a redirect", () => {
      it("should answer while the Click table is locked", async () => {
        const scopedDomainId = await createScopedDomain()
        const hostname = (
          await database.db.domain.update({
            where: { id: scopedDomainId },
            data: { rootUrl: "https://acme.com/" },
          })
        ).hostname
        const linkLookup = createPostgresLinkLookup(database.db)
        const clickStorage = createPostgresClickStorage(database.db, { batchSize: 1 })
        const handleRedirect = createRedirectHandler({ linkLookup, clickStorage })
        const tasks: Promise<unknown>[] = []

        await database.db.$transaction(async transaction => {
          await transaction.$executeRaw`LOCK TABLE "Click" IN ACCESS EXCLUSIVE MODE`

          const response = await handleRedirect(new Request(`https://${hostname}/`), task => {
            tasks.push(task)
          })
          await Promise.all(tasks)

          expect(response.status).toBe(302)
          expect(response.headers.get("location")).toBe("https://acme.com/")
        })

        await clickStorage.flush()

        expect(await countClicks(scopedDomainId)).toBe(1)
      })

      it("should keep a deleted link's redirect working from the cache", async () => {
        const scopedDomainId = await createScopedDomain()
        const domain = await database.db.domain.findUniqueOrThrow({
          where: { id: scopedDomainId },
        })
        const link = await database.db.link.create({
          data: {
            workspaceId,
            domainId: scopedDomainId,
            slug: "deleted-later",
            destination: "https://acme.com/deleted",
          },
        })
        const linkLookup = createPostgresLinkLookup(database.db)
        const clickStorage = createPostgresClickStorage(database.db)
        const handleRedirect = createRedirectHandler({ linkLookup, clickStorage })
        const url = `https://${domain.hostname}/deleted-later`
        const firstTasks: Promise<unknown>[] = []
        await handleRedirect(new Request(url), task => {
          firstTasks.push(task)
        })
        await Promise.all(firstTasks)
        await clickStorage.flush()

        await database.db.link.delete({ where: { id: link.id } })

        const tasks: Promise<unknown>[] = []
        const response = await handleRedirect(new Request(url), task => {
          tasks.push(task)
        })
        await Promise.all(tasks)
        await clickStorage.flush()

        expect(response.status).toBe(302)
        expect(await countClicks(scopedDomainId)).toBe(0)
      })
    })

    describe("during an outage", () => {
      it("should keep clicks and save them when the database returns", async () => {
        const scopedDomainId = await createScopedDomain()
        const consoleError = spyOn(console, "error").mockImplementation(() => {})
        let isDown = true
        const flakyDb = new Proxy(database.db, {
          get(target, property, receiver) {
            if (isDown && property === "$executeRaw") {
              return () => Promise.reject(new Error("Connection refused"))
            }

            const value: unknown = Reflect.get(target, property, receiver)

            return typeof value === "function" ? value.bind(target) : value
          },
        })
        const storage = createPostgresClickStorage(flakyDb, { flushIntervalMs: 60_000 })

        storage.record(createClickEvent(scopedDomainId))
        await storage.flush()
        isDown = false
        await storage.flush()
        consoleError.mockRestore()

        expect(await countClicks(scopedDomainId)).toBe(1)
      })

      it("should retry on its timer after a failed batch", async () => {
        const scopedDomainId = await createScopedDomain()
        const consoleError = spyOn(console, "error").mockImplementation(() => {})
        let isDown = true
        const flakyDb = new Proxy(database.db, {
          get(target, property, receiver) {
            if (isDown && property === "$executeRaw") {
              return () => Promise.reject(new Error("Connection refused"))
            }

            const value: unknown = Reflect.get(target, property, receiver)

            return typeof value === "function" ? value.bind(target) : value
          },
        })
        const storage = createPostgresClickStorage(flakyDb, { flushIntervalMs: 20 })

        storage.record(createClickEvent(scopedDomainId))
        await storage.flush()
        isDown = false
        await waitForClicks(scopedDomainId, 1)
        consoleError.mockRestore()
      })

      it("should keep every click while the database refuses writes", async () => {
        const readOnly = await createTestDatabase()
        const consoleError = spyOn(console, "error").mockImplementation(() => {})
        const { domain } = await seedWorkspace(readOnly, "go.acme.com")
        const [{ name } = { name: "" }] = await readOnly.db.$queryRaw<{ name: string }[]>`
          SELECT current_database() AS name
        `
        await readOnly.db.$executeRawUnsafe(
          `ALTER DATABASE "${name}" SET default_transaction_read_only = on`,
        )
        await readOnly.db.$disconnect()
        const storage = createPostgresClickStorage(readOnly.db, { flushIntervalMs: 60_000 })

        for (const _ of [1, 2, 3, 4, 5]) {
          storage.record(createClickEvent(domain.id))
        }
        await storage.flush()
        const countWhileReadOnly = await readOnly.db.click.count()

        await readOnly.db.$transaction(async transaction => {
          await transaction.$executeRawUnsafe("SET TRANSACTION READ WRITE")
          await transaction.$executeRawUnsafe(
            `ALTER DATABASE "${name}" RESET default_transaction_read_only`,
          )
        })
        await readOnly.db.$disconnect()
        await storage.close()
        const countAfterRecovery = await readOnly.db.click.count()
        consoleError.mockRestore()
        await readOnly.drop()

        expect(countWhileReadOnly).toBe(0)
        expect(countAfterRecovery).toBe(5)
      }, 60_000)

      it("should drop the oldest clicks when the buffer is full", async () => {
        const scopedDomainId = await createScopedDomain()
        const consoleWarn = spyOn(console, "warn").mockImplementation(() => {})
        const storage = createPostgresClickStorage(database.db, {
          flushIntervalMs: 60_000,
          maxBufferedClicks: 2,
        })

        storage.record(createClickEvent(scopedDomainId, { referrer: "https://one.example.org/" }))
        storage.record(createClickEvent(scopedDomainId, { referrer: "https://two.example.org/" }))
        storage.record(createClickEvent(scopedDomainId, { referrer: "https://three.example.org/" }))
        await storage.close()
        consoleWarn.mockRestore()

        const clicks = await database.db.click.findMany({ where: { domainId: scopedDomainId } })

        expect(clicks).toHaveLength(2)
        expect(clicks.map(click => click.referrer)).toEqual(
          expect.arrayContaining(["https://three.example.org/", "https://two.example.org/"]),
        )
      })
    })
  })
})
