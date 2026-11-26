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

  function reconcile(setup = tls.setup) {
    const { db, domains } = testApp

    return createSetupReconciler({ db, domains: { ...domains, setup } })()
  }

  function createDomain(hostname: string, verificationStatus: "pending" | "verified") {
    return testApp.db.domain.create({ data: { workspaceId, hostname, verificationStatus } })
  }

  function holdHostnames(...hostnames: string[]) {
    for (const hostname of hostnames) {
      tls.states.set(hostname, { status: "verified", detail: null })
    }
  }

  beforeAll(async () => {
    // A reconcile that deletes anything says so, which would only add noise here.
    warn = spyOn(console, "warn").mockImplementation(() => {})
    testApp = await createTestApp()
    const workspace = await testApp.db.workspace.create({ data: { name: "Acme", slug: "acme" } })
    workspaceId = workspace.id
  }, 60_000)

  beforeEach(async () => {
    tls = createFakeDomainSetup()
    await testApp.db.domain.deleteMany()
  })

  afterAll(async () => {
    warn?.mockRestore()
    await testApp?.drop()
  })

  describe("happy paths", () => {
    it("should delete a hostname that no domain claims", async () => {
      holdHostnames("gone.acme.com")

      expect(await reconcile()).toBe(1)
      expect(tls.states.size).toBe(0)
    })

    it("should keep the hostname of a verified domain, in any case", async () => {
      await createDomain("Go.Acme.com", "verified")
      holdHostnames("go.acme.com")

      expect(await reconcile()).toBe(0)
      expect(tls.states.has("go.acme.com")).toBe(true)
    })

    it("should delete the hostname of a domain that went pending", async () => {
      await createDomain("lost.acme.com", "pending")
      holdHostnames("lost.acme.com")

      expect(await reconcile()).toBe(1)
      expect(tls.states.size).toBe(0)
    })

    it("should keep the hostname of a shared domain", async () => {
      await testApp.db.domain.create({
        data: { hostname: "share.example", shared: true, verificationStatus: "pending" },
      })
      holdHostnames("share.example")

      expect(await reconcile()).toBe(0)
    })
  })

  describe("sad paths", () => {
    it("should keep deleting the others when one removal fails", async () => {
      const error = spyOn(console, "error").mockImplementation(() => {})
      holdHostnames("first.acme.com", "second.acme.com")
      const removeDomain = spyOn(tls.setup, "removeDomain")
      removeDomain.mockRejectedValueOnce(new Error("Cloudflare answered 500"))

      const deleted = await reconcile()
      removeDomain.mockRestore()
      error.mockRestore()

      expect(deleted).toBe(1)
      expect(tls.states.size).toBe(1)
    })
  })

  describe("edge cases", () => {
    it("should do nothing for a setup that keeps no list, like Caddy", async () => {
      expect(await reconcile(testApp.domains.setup)).toBe(0)
    })
  })
})
