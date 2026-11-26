import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createFakeDomainSetup } from "../services/domains/test-domain-setup"
import { createTestApp } from "../test-app"
import { createSetupReconciler } from "./setup-reconciler"

describe.skipIf(skipWithoutPostgres)("createSetupReconciler", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let tls: ReturnType<typeof createFakeDomainSetup>
  let workspaceId: string
  let warn: ReturnType<typeof spyOn>

  function createReconciler(options: { maxLeftovers?: number; db?: typeof testApp.db } = {}) {
    const { db = testApp.db, maxLeftovers } = options

    return createSetupReconciler({
      db,
      domains: { ...testApp.domains, setup: tls.setup },
      maxLeftovers,
    })
  }

  function createDomain(hostname: string, verificationStatus: "pending" | "verified") {
    return testApp.db.domain.create({ data: { workspaceId, hostname, verificationStatus } })
  }

  function holdHostnames(...hostnames: string[]) {
    for (const hostname of hostnames) {
      tls.states.set(hostname, { status: "verified", detail: null })
    }
  }

  /** Holds `count` hostnames that verified domains claim, so a zone looks like a busy one. */
  async function holdClaimedHostnames(count: number) {
    for (let index = 1; index <= count; index += 1) {
      const hostname = `claimed-${index}.acme.com`

      await createDomain(hostname, "verified")
      holdHostnames(hostname)
    }
  }

  beforeAll(async () => {
    // Every delete and every skipped run warns, which would only add noise here.
    warn = spyOn(console, "warn").mockImplementation(() => {})
    testApp = await createTestApp()
    const workspace = await testApp.db.workspace.create({ data: { name: "Acme", slug: "acme" } })
    workspaceId = workspace.id
  }, 60_000)

  beforeEach(async () => {
    tls = createFakeDomainSetup()
    warn.mockClear()
    await testApp.db.domain.deleteMany()
    await testApp.db.jobState.deleteMany()
  })

  afterAll(async () => {
    warn?.mockRestore()
    await testApp?.drop()
  })

  describe("happy paths", () => {
    it("should delete a leftover only once two runs in a row found it", async () => {
      await holdClaimedHostnames(3)
      holdHostnames("gone.acme.com")
      const reconcile = createReconciler()

      const first = await reconcile()
      const isKeptAfterFirst = tls.states.has("gone.acme.com")
      const second = await reconcile()

      expect(first).toBe(0)
      expect(isKeptAfterFirst).toBe(true)
      expect(second).toBe(1)
      expect(tls.states.has("gone.acme.com")).toBe(false)
      expect(tls.states.size).toBe(3)
    })

    it("should remember a leftover across a restart", async () => {
      await holdClaimedHostnames(3)
      holdHostnames("gone.acme.com")

      await createReconciler()()

      expect(await createReconciler()()).toBe(1)
      expect(tls.states.has("gone.acme.com")).toBe(false)
    })

    it("should keep the hostname of a verified domain, in any case", async () => {
      await createDomain("Go.Acme.com", "verified")
      holdHostnames("go.acme.com")
      const reconcile = createReconciler()

      await reconcile()

      expect(await reconcile()).toBe(0)
      expect(tls.states.has("go.acme.com")).toBe(true)
    })

    it("should delete the hostname of a domain that went pending", async () => {
      await holdClaimedHostnames(3)
      await createDomain("lost.acme.com", "pending")
      holdHostnames("lost.acme.com")
      const reconcile = createReconciler()

      await reconcile()

      expect(await reconcile()).toBe(1)
      expect(tls.states.has("lost.acme.com")).toBe(false)
    })

    it("should keep the hostname of a shared domain", async () => {
      await testApp.db.domain.create({
        data: { hostname: "share.example", shared: true, verificationStatus: "pending" },
      })
      holdHostnames("share.example")
      const reconcile = createReconciler()

      await reconcile()

      expect(await reconcile()).toBe(0)
    })
  })

  describe("failing safe", () => {
    it("should delete nothing when the database has no domains at all", async () => {
      holdHostnames("first.acme.com", "second.acme.com", "third.acme.com")
      const reconcile = createReconciler()

      await reconcile()
      await reconcile()

      expect(tls.states.size).toBe(3)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("Skipped the hostname cleanup"))
    })

    it("should delete nothing when leftovers pass the limit", async () => {
      await holdClaimedHostnames(10)
      holdHostnames("first.acme.com", "second.acme.com", "third.acme.com")
      const reconcile = createReconciler({ maxLeftovers: 2 })

      await reconcile()

      expect(await reconcile()).toBe(0)
      expect(tls.states.size).toBe(13)
    })

    it("should delete nothing when more than half of the hostnames are leftovers", async () => {
      await holdClaimedHostnames(1)
      holdHostnames("first.acme.com", "second.acme.com")
      const reconcile = createReconciler()

      await reconcile()

      expect(await reconcile()).toBe(0)
      expect(tls.states.size).toBe(3)
    })

    it("should keep a leftover that a domain claimed before the next run", async () => {
      await holdClaimedHostnames(3)
      holdHostnames("back.acme.com")
      const reconcile = createReconciler()

      await reconcile()
      await createDomain("back.acme.com", "verified")

      expect(await reconcile()).toBe(0)
      expect(tls.states.has("back.acme.com")).toBe(true)
    })

    it("should read the database again just before each delete", async () => {
      await holdClaimedHostnames(3)
      holdHostnames("race.acme.com")
      const { db } = testApp
      let shouldClaim = false
      // The real database, with a domain that gets verified just after the run lists its leftovers.
      const racingDb = {
        jobState: db.jobState,
        domain: {
          count: db.domain.count.bind(db.domain),
          async findMany(args: Parameters<typeof db.domain.findMany>[0]) {
            const rows = await db.domain.findMany(args)

            if (shouldClaim) {
              await createDomain("race.acme.com", "verified")
            }

            return rows
          },
        },
      } as unknown as typeof db
      const reconcile = createReconciler({ db: racingDb })

      await reconcile()
      shouldClaim = true

      expect(await reconcile()).toBe(0)
      expect(tls.states.has("race.acme.com")).toBe(true)
    })
  })

  describe("sad paths", () => {
    it("should retry a removal that failed at the next run", async () => {
      const error = spyOn(console, "error").mockImplementation(() => {})
      await holdClaimedHostnames(3)
      holdHostnames("stuck.acme.com")
      const removeDomain = spyOn(tls.setup, "removeDomain")
      removeDomain.mockRejectedValueOnce(new Error("Cloudflare answered 500"))
      const reconcile = createReconciler()

      await reconcile()
      const failedRun = await reconcile()
      const retriedRun = await reconcile()
      removeDomain.mockRestore()
      error.mockRestore()

      expect(failedRun).toBe(0)
      expect(retriedRun).toBe(1)
      expect(tls.states.has("stuck.acme.com")).toBe(false)
    })
  })

  describe("edge cases", () => {
    it("should do nothing for a setup that keeps no list, like Caddy", async () => {
      const reconcile = createSetupReconciler({ db: testApp.db, domains: testApp.domains })

      expect(await reconcile()).toBe(0)
    })
  })
})
