import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import type { KvStore } from "../services/cloudflare/kv"
import { createTestApp } from "../test-app"
import { createKvSync, reconcileKv } from "./kv-sync"

/** KV held in memory. `failure` makes every write fail, as an outage at Cloudflare does. */
function createMemoryKv() {
  const values = new Map<string, string>()
  const state = { failure: undefined as string | undefined }

  function checkFailure() {
    if (state.failure) {
      throw new Error(state.failure)
    }
  }

  const store: KvStore = {
    async putMany(entries) {
      checkFailure()

      for (const { key, value } of entries) {
        values.set(key, value)
      }
    },
    async deleteMany(keys) {
      checkFailure()

      for (const key of keys) {
        values.delete(key)
      }
    },
    async listKeys(prefix) {
      return [...values.keys()].filter(key => key.startsWith(prefix))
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

  beforeAll(async () => {
    testApp = await createTestApp({ kvDomainSync: true })
    kv = createMemoryKv()
    syncOutbox = createKvSync({ db: testApp.db, kv: kv.store }).syncOutbox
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
    await Bun.sleep(20)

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

  describe("reconcile", () => {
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
