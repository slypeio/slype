import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { DAY_MS } from "@underpin/utils"
import { KvRefusedKeysError, type KvStore } from "../services/cloudflare/kv"
import { createTestApp } from "../test-app"
import { createKvSync, MAX_ATTEMPTS, reconcileKv } from "./kv-sync"
import { purgeOutbox } from "./outbox-purge"

/**
 * KV held in memory. `failure` makes every write fail, as an outage at Cloudflare does.
 * `refusedKey` makes Cloudflare refuse that one key and write the rest, as its bulk API does.
 */
function createMemoryKv() {
  const values = new Map<string, string>()
  const hashes = new Map<string, string>()
  const state = {
    failure: undefined as string | undefined,
    refusedKey: undefined as string | undefined,
    writes: 0,
  }

  function checkFailure() {
    if (state.failure) {
      throw new Error(state.failure)
    }
  }

  const store: KvStore = {
    async putMany(entries) {
      checkFailure()

      for (const { key, value, metadata } of entries) {
        if (key === state.refusedKey) {
          continue
        }

        state.writes += 1
        values.set(key, value)
        hashes.delete(key)

        if (metadata) {
          hashes.set(key, metadata.hash)
        }
      }

      if (entries.some(({ key }) => key === state.refusedKey)) {
        throw new KvRefusedKeysError([state.refusedKey ?? ""])
      }
    },
    async deleteMany(keys) {
      checkFailure()

      for (const key of keys) {
        values.delete(key)
        hashes.delete(key)
      }
    },
    async listKeys(prefix) {
      return [...values.keys()]
        .filter(key => key.startsWith(prefix))
        .map(name => ({ name, hash: hashes.get(name) }))
    },
  }

  return {
    store,
    state,
    read(key: string) {
      const value = values.get(key)
      return value === undefined ? undefined : (JSON.parse(value) as Record<string, unknown>)
    },
    has: (key: string) => values.has(key),
  }
}

describe.skipIf(skipWithoutPostgres)("KV sync", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let kv: ReturnType<typeof createMemoryKv>
  let syncOutbox: () => Promise<number>
  let hasParkedRows: () => Promise<boolean>

  beforeAll(async () => {
    testApp = await createTestApp({ kvDomainSync: true })
    kv = createMemoryKv()
    const kvSync = createKvSync({ db: testApp.db, kv: kv.store })

    syncOutbox = kvSync.syncOutbox
    hasParkedRows = kvSync.hasParkedRows
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  async function createSetup() {
    const owner = await testApp.createOwner()
    const domain = await testApp.createDomain(owner.workspaceId)
    const key = await testApp.createKey(owner)

    return { ...owner, domain, key, path: `/workspaces/${owner.workspaceId}` }
  }

  type Setup = Awaited<ReturnType<typeof createSetup>>

  async function createLink({ key, path, domain }: Setup, slug: string) {
    const { body } = await testApp.rest<{ id: string }>("POST", `${path}/links`, {
      key,
      body: { domainId: domain.id, slug, destination: "https://acme.com/old" },
    })

    return body
  }

  /** Waits for writes queued outside a transaction, then syncs every pending row. */
  async function sync() {
    await testApp.settleBackgroundTasks()

    while ((await syncOutbox()) > 0) {
      // A full batch leaves more rows, so the loop runs until none are pending.
    }
  }

  describe("links", () => {
    it("should write a new link to KV", async () => {
      const setup = await createSetup()
      const link = await createLink(setup, "Launch")

      await sync()

      expect(kv.read(`${setup.domain.hostname}/launch`)).toEqual({
        id: link.id,
        domainId: setup.domain.id,
        destination: "https://acme.com/old",
        status: "active",
      })
    })

    it("should write an edited destination over the old one", async () => {
      const setup = await createSetup()
      const link = await createLink(setup, "edited")

      await sync()
      await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { destination: "https://acme.com/new" },
      })
      await sync()

      expect(kv.read(`${setup.domain.hostname}/edited`)?.destination).toBe("https://acme.com/new")
    })

    it("should write an archived link with its status", async () => {
      const setup = await createSetup()
      const link = await createLink(setup, "archived")

      await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { status: "archived" },
      })
      await sync()

      expect(kv.read(`${setup.domain.hostname}/archived`)?.status).toBe("archived")
    })

    it("should move a renamed link to its new key", async () => {
      const setup = await createSetup()
      const link = await createLink(setup, "before")

      await sync()
      await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { slug: "after" },
      })
      await sync()

      expect(kv.has(`${setup.domain.hostname}/before`)).toBe(false)
      expect(kv.read(`${setup.domain.hostname}/after`)?.id).toBe(link.id)
    })

    it("should delete a deleted link's key", async () => {
      const setup = await createSetup()
      const link = await createLink(setup, "gone")

      await sync()
      await testApp.rest("DELETE", `${setup.path}/links/${link.id}`, { key: setup.key })
      await sync()

      expect(kv.has(`${setup.domain.hostname}/gone`)).toBe(false)
    })
  })

  describe("domains", () => {
    it("should write a domain's root and 404 URLs", async () => {
      const setup = await createSetup()

      await testApp.call(
        "domains/update",
        {
          workspaceId: setup.workspaceId,
          domainId: setup.domain.id,
          rootUrl: "https://acme.com/",
          notFoundUrl: "https://acme.com/missing",
        },
        setup.cookie,
      )
      await sync()

      expect(kv.read(setup.domain.hostname)).toEqual({
        id: setup.domain.id,
        hostname: setup.domain.hostname,
        verificationStatus: "pending",
        rootUrl: "https://acme.com/",
        notFoundUrl: "https://acme.com/missing",
      })
    })

    it("should delete a deleted domain and every link key on it", async () => {
      const setup = await createSetup()
      const { hostname } = setup.domain

      await createLink(setup, "first")
      await createLink(setup, "second")
      await testApp.call(
        "domains/update",
        { workspaceId: setup.workspaceId, domainId: setup.domain.id, rootUrl: "https://acme.com/" },
        setup.cookie,
      )
      await sync()
      await testApp.call(
        "domains/delete",
        { workspaceId: setup.workspaceId, domainId: setup.domain.id, confirmHostname: hostname },
        setup.cookie,
      )
      await sync()

      expect(kv.has(hostname)).toBe(false)
      expect(await kv.store.listKeys(`${hostname}/`)).toEqual([])
    })
  })

  describe("workspaces", () => {
    it("should delete a deleted workspace's links on a shared domain", async () => {
      const sharedDomain = await testApp.createDomain(null, true)
      const owner = await testApp.createOwner()
      const other = await testApp.createOwner()
      const ownerKey = await testApp.createKey(owner)
      const otherKey = await testApp.createKey(other)

      for (const [{ workspaceId }, key, slug] of [
        [owner, ownerKey, "leaving"],
        [other, otherKey, "staying"],
      ] as const) {
        await testApp.rest("POST", `/workspaces/${workspaceId}/links`, {
          key,
          body: { domainId: sharedDomain.id, slug, destination: "https://acme.com/" },
        })
      }

      await sync()
      await testApp.call("workspaces/delete", { workspaceId: owner.workspaceId }, owner.cookie)
      await sync()

      expect(kv.has(`${sharedDomain.hostname}/leaving`)).toBe(false)
      expect(kv.has(`${sharedDomain.hostname}/staying`)).toBe(true)
    })
  })

  describe("failures", () => {
    it("should keep a failed batch and save it on the next run", async () => {
      const setup = await createSetup()

      await createLink(setup, "retried")
      kv.state.failure = "Cloudflare is down"

      const error = await syncOutbox().catch((error: unknown) => error)
      const [row] = await testApp.db.outbox.findMany({
        where: { hostname: setup.domain.hostname.toLowerCase(), slug: "retried" },
      })

      kv.state.failure = undefined
      await sync()

      expect(error).toMatchObject({ message: "Cloudflare is down" })
      expect(row).toMatchObject({ attempts: 1, lastError: "Cloudflare is down", processedAt: null })
      expect(kv.has(`${setup.domain.hostname}/retried`)).toBe(true)
    })
  })

  describe("parked rows", () => {
    it("should park a row that keeps failing, sync later rows, and clear it at reconcile", async () => {
      const consoleError = spyOn(console, "error").mockImplementation(() => {})
      const setup = await createSetup()
      const { hostname } = setup.domain

      await sync()
      await createLink(setup, "refused")
      kv.state.refusedKey = `${hostname}/refused`

      for (const _ of [1, 2, 3, 4, 5]) {
        await syncOutbox().catch(() => {})
      }

      await createLink(setup, "later")
      await sync()

      const parked = await testApp.db.outbox.findFirstOrThrow({
        where: { hostname, slug: "refused" },
      })

      kv.state.refusedKey = undefined
      expect(await hasParkedRows()).toBe(true)
      await reconcileKv({ db: testApp.db, kv: kv.store })
      consoleError.mockRestore()

      expect(parked).toMatchObject({ attempts: 5, processedAt: null })
      expect(kv.has(`${hostname}/later`)).toBe(true)
      expect(kv.has(`${hostname}/refused`)).toBe(true)
      expect(await hasParkedRows()).toBe(false)
    })

    it("should count a refused key against its own row only", async () => {
      const consoleError = spyOn(console, "error").mockImplementation(() => {})
      const setup = await createSetup()
      const { hostname } = setup.domain

      await sync()
      await createLink(setup, "rejected")
      await createLink(setup, "accepted")
      kv.state.refusedKey = `${hostname}/rejected`
      await syncOutbox().catch(() => {})
      kv.state.refusedKey = undefined
      consoleError.mockRestore()

      const rows = await testApp.db.outbox.findMany({
        where: { hostname },
        orderBy: { slug: "asc" },
      })

      expect(
        rows.map(({ slug, attempts, processedAt }) => [slug, attempts, processedAt !== null]),
      ).toEqual([
        ["accepted", 0, true],
        ["rejected", 1, false],
      ])
      expect(kv.has(`${hostname}/accepted`)).toBe(true)
    })
  })

  describe("purge", () => {
    async function createOutboxRow(createdAt: Date, processedAt: Date | null, attempts = 0) {
      const hostname = `${crypto.randomUUID()}.purge.example.com`

      await testApp.db.outbox.create({
        data: { action: "delete", hostname, slug: "a", createdAt, processedAt, attempts },
      })

      return hostname
    }

    const longAgo = new Date(Date.now() - 8 * DAY_MS)

    it("should delete every row older than a week when the sync is off", async () => {
      const old = await createOutboxRow(longAgo, null)
      const recent = await createOutboxRow(new Date(), null)

      await purgeOutbox(testApp.db, { isSyncOn: false })

      expect(await testApp.db.outbox.count({ where: { hostname: old } })).toBe(0)
      expect(await testApp.db.outbox.count({ where: { hostname: recent } })).toBe(1)
    })

    it("should keep an unprocessed row when the sync is on", async () => {
      const pending = await createOutboxRow(longAgo, null)
      const done = await createOutboxRow(longAgo, longAgo)

      await purgeOutbox(testApp.db, { isSyncOn: true })

      expect(await testApp.db.outbox.count({ where: { hostname: pending } })).toBe(1)
      expect(await testApp.db.outbox.count({ where: { hostname: done } })).toBe(0)
    })

    it("should delete a parked row older than a week when the sync is on", async () => {
      const parked = await createOutboxRow(longAgo, null, MAX_ATTEMPTS)

      await purgeOutbox(testApp.db, { isSyncOn: true })

      expect(await testApp.db.outbox.count({ where: { hostname: parked } })).toBe(0)
    })
  })

  describe("reconcile", () => {
    it("should write nothing when KV already matches", async () => {
      const setup = await createSetup()

      await createLink(setup, "unchanged")
      await reconcileKv({ db: testApp.db, kv: kv.store })

      const writesBefore = kv.state.writes
      const result = await reconcileKv({ db: testApp.db, kv: kv.store })

      expect(result.written).toBe(0)
      expect(kv.state.writes).toBe(writesBefore)
    })

    it("should write every domain and link, and delete every other key", async () => {
      const setup = await createSetup()
      const reconciled = createMemoryKv()
      const { hostname } = setup.domain

      await createLink(setup, "active")
      const archived = await createLink(setup, "hidden")

      await testApp.db.link.update({ where: { id: archived.id }, data: { status: "archived" } })
      await reconciled.store.putMany([{ key: `${hostname}/deleted-long-ago`, value: "{}" }])
      await reconcileKv({ db: testApp.db, kv: reconciled.store })

      expect(reconciled.read(hostname)?.id).toBe(setup.domain.id)
      expect(reconciled.read(`${hostname}/active`)?.status).toBe("active")
      expect(reconciled.read(`${hostname}/hidden`)?.status).toBe("archived")
      expect(reconciled.has(`${hostname}/deleted-long-ago`)).toBe(false)
    })

    it("should end with the newest value when a pending row is applied after it", async () => {
      const setup = await createSetup()
      const link = await createLink(setup, "pending")

      await testApp.rest("PATCH", `${setup.path}/links/${link.id}`, {
        key: setup.key,
        body: { destination: "https://acme.com/new" },
      })
      await reconcileKv({ db: testApp.db, kv: kv.store })
      await sync()

      expect(kv.read(`${setup.domain.hostname}/pending`)?.destination).toBe("https://acme.com/new")
    })
  })
})
