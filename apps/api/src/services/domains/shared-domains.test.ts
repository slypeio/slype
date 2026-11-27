import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createTestApp } from "../../test-app"
import { createLinkLookup } from "../cloudflare/kv-domain-sync"
import { applySharedDomains } from "./shared-domains"

describe.skipIf(skipWithoutPostgres)("applySharedDomains", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let invalidated: string[]
  let error: ReturnType<typeof spyOn>

  function apply(hostnames: string[]) {
    const services = {
      dashboardHostname: "app.slype.example",
      invalidateDomain: (hostname: string) => void invalidated.push(hostname),
    }

    return applySharedDomains(testApp.db, services, hostnames)
  }

  beforeAll(async () => {
    // Each skipped hostname logs an error, which would only add noise here.
    error = spyOn(console, "error").mockImplementation(() => {})
    testApp = await createTestApp()
  }, 60_000)

  beforeEach(async () => {
    invalidated = []
    error.mockClear()
    await testApp.db.outbox.deleteMany()
    await testApp.db.domain.deleteMany()
    await testApp.db.workspace.deleteMany()
  })

  afterAll(async () => {
    error?.mockRestore()
    await testApp?.drop()
  })

  describe("happy paths", () => {
    it("should create each hostname as a verified shared domain", async () => {
      const changed = await apply(["slype.link", "go.slype.example"])
      const domains = await testApp.db.domain.findMany({ orderBy: { hostname: "asc" } })

      expect(changed).toEqual(["slype.link", "go.slype.example"])
      expect(invalidated).toEqual(["slype.link", "go.slype.example"])
      expect(domains).toMatchObject([
        { hostname: "go.slype.example", shared: true, workspaceId: null },
        { hostname: "slype.link", shared: true, workspaceId: null },
      ])
      expect(domains.every(domain => domain.verificationStatus === "verified")).toBe(true)
      expect(domains.every(domain => domain.verifiedAt !== null)).toBe(true)
    })

    it("should verify a shared domain that is pending", async () => {
      const pending = await testApp.db.domain.create({
        data: { hostname: "slype.link", shared: true, verificationStatus: "pending" },
      })

      const changed = await apply(["slype.link"])
      const domain = await testApp.db.domain.findUniqueOrThrow({ where: { id: pending.id } })

      expect(changed).toEqual(["slype.link"])
      expect(domain.verificationStatus).toBe("verified")
      expect(await testApp.db.domain.count()).toBe(1)
    })

    it("should redirect a link on the new shared domain", async () => {
      await apply(["slype.link"])
      const workspace = await testApp.db.workspace.create({ data: { name: "Acme", slug: "acme" } })
      const domain = await testApp.db.domain.findFirstOrThrow({ where: { hostname: "slype.link" } })
      await testApp.db.link.create({
        data: {
          workspaceId: workspace.id,
          domainId: domain.id,
          slug: "launch",
          destination: "https://acme.com/launch",
        },
      })

      const response = await testApp.handleRedirect(new Request("http://slype.link/launch"))

      expect(response.status).toBe(302)
      expect(response.headers.get("location")).toBe("https://acme.com/launch")
    })

    it("should queue the domain for KV when the sync is on", async () => {
      const linkLookup = createLinkLookup(testApp.db, { kvDomainSync: true })

      const services = {
        dashboardHostname: "app.slype.example",
        invalidateDomain: (hostname: string) => linkLookup.invalidateDomain(hostname),
      }

      await applySharedDomains(testApp.db, services, ["Slype.link"])

      // The KV row is written after the change, without blocking it.
      const deadline = Date.now() + 2000
      while ((await testApp.db.outbox.count()) === 0 && Date.now() < deadline) {
        await Bun.sleep(20)
      }

      expect(await testApp.db.outbox.findMany()).toMatchObject([
        { action: "upsert", hostname: "slype.link", slug: null },
      ])
    })
  })

  describe("edge cases", () => {
    it("should change nothing on a second run", async () => {
      await apply(["slype.link"])
      const before = await testApp.db.domain.findFirstOrThrow()
      invalidated = []

      const changed = await apply(["slype.link"])
      const after = await testApp.db.domain.findFirstOrThrow()

      expect(changed).toEqual([])
      expect(invalidated).toEqual([])
      expect(after).toEqual(before)
    })

    it("should change nothing when the variable is unset", async () => {
      const changed = await apply([])

      expect(changed).toEqual([])
      expect(await testApp.db.domain.count()).toBe(0)
    })

    it("should apply a hostname listed twice once", async () => {
      expect(await apply(["slype.link", "slype.link"])).toEqual(["slype.link"])
      expect(await testApp.db.domain.count()).toBe(1)
    })
  })

  describe("sad paths", () => {
    it("should leave a hostname a workspace owns alone", async () => {
      const workspace = await testApp.db.workspace.create({ data: { name: "Acme", slug: "acme" } })
      const owned = await testApp.db.domain.create({
        data: { workspaceId: workspace.id, hostname: "slype.link", verificationStatus: "pending" },
      })

      const changed = await apply(["slype.link"])
      const domain = await testApp.db.domain.findUniqueOrThrow({ where: { id: owned.id } })

      expect(changed).toEqual([])
      expect(domain).toMatchObject({ shared: false, verificationStatus: "pending" })
      expect(error).toHaveBeenCalledWith(expect.stringContaining("a workspace owns it"))
    })

    it("should apply the other hostnames when one fails", async () => {
      const services = {
        dashboardHostname: "app.slype.example",
        invalidateDomain: (hostname: string) => {
          if (hostname === "broken.slype.example") {
            throw new Error("Cache down")
          }
        },
      }

      const changed = await applySharedDomains(testApp.db, services, [
        "broken.slype.example",
        "slype.link",
      ])

      expect(changed).toEqual(["slype.link"])
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining("broken.slype.example"),
        expect.any(Error),
      )
    })

    it("should skip the dashboard's hostname", async () => {
      const changed = await apply(["app.slype.example", "slype.link"])

      expect(changed).toEqual(["slype.link"])
      expect(await testApp.db.domain.count()).toBe(1)
      expect(error).toHaveBeenCalledWith(expect.stringContaining("serves the dashboard"))
    })
  })
})
