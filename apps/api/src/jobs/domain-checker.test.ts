import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { DNS_CANARY_NAME, getVerificationRecord } from "../services/domains/dns"
import { createFakeDomainSetup } from "../services/domains/test-domain-setup"
import { refreshSetupState } from "../services/domains/verification"
import { createTestApp } from "../test-app"
import { createDomainChecker } from "./domain-checker"

describe.skipIf(skipWithoutPostgres)("createDomainChecker", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let workspaceId: string
  let sequence = 0

  /** Checks every domain, however recently it was checked. */
  async function checkDomains() {
    const { db, domains } = testApp

    await db.domain.updateMany({ data: { lastCheckedAt: null } })

    return createDomainChecker({ db, domains })()
  }

  async function createDomain(verificationStatus: "pending" | "verified") {
    sequence += 1

    return testApp.db.domain.create({
      data: { workspaceId, hostname: `go-${sequence}.acme.com`, verificationStatus },
    })
  }

  function publishRecord(hostname: string) {
    const { name, value } = getVerificationRecord(workspaceId, hostname)
    testApp.dns.records.set(name, [value])
  }

  function reload(id: string) {
    return testApp.db.domain.findUniqueOrThrow({ where: { id } })
  }

  beforeAll(async () => {
    testApp = await createTestApp()
    const workspace = await testApp.db.workspace.create({ data: { name: "Acme", slug: "acme" } })
    workspaceId = workspace.id
  }, 60_000)

  beforeEach(async () => {
    testApp.dns.records.clear()
    testApp.dns.records.set(DNS_CANARY_NAME, ["v=spf1 -all"])
    testApp.dns.state.failure = undefined
    await testApp.db.domain.deleteMany()
  })

  afterAll(async () => {
    await testApp?.drop()
  })

  describe("happy paths", () => {
    it("should keep a verified domain whose record is present", async () => {
      const domain = await createDomain("verified")
      publishRecord(domain.hostname)

      await checkDomains()

      expect(await reload(domain.id)).toMatchObject({
        verificationStatus: "verified",
        failedChecks: 0,
        lastCheckedAt: expect.any(Date),
      })
    })

    it("should return a domain to pending after two checks find no record", async () => {
      const warn = spyOn(console, "warn").mockImplementation(() => {})
      const domain = await createDomain("verified")

      await checkDomains()
      const afterFirstCheck = await reload(domain.id)
      await checkDomains()
      const afterSecondCheck = await reload(domain.id)
      warn.mockRestore()

      expect(afterFirstCheck).toMatchObject({ verificationStatus: "verified", failedChecks: 1 })
      expect(afterSecondCheck).toMatchObject({ verificationStatus: "pending", failedChecks: 0 })
    })

    it("should mark a domain created as verified as proven when it returns to pending", async () => {
      const warn = spyOn(console, "warn").mockImplementation(() => {})
      const domain = await createDomain("verified")

      await checkDomains()
      await checkDomains()
      warn.mockRestore()

      expect(await reload(domain.id)).toMatchObject({
        verificationStatus: "pending",
        verifiedAt: expect.any(Date),
      })
    })

    it("should stop a domain's redirects once it returns to pending", async () => {
      const warn = spyOn(console, "warn").mockImplementation(() => {})
      const domain = await createDomain("verified")
      await testApp.db.domain.update({
        where: { id: domain.id },
        data: { rootUrl: "https://acme.com" },
      })
      const url = `http://${domain.hostname}/`
      const before = await testApp.handleRedirect(new Request(url))

      await checkDomains()
      await checkDomains()
      const after = await testApp.handleRedirect(new Request(url))
      warn.mockRestore()

      expect(before.status).toBe(302)
      expect(after.status).toBe(404)
    })

    it("should verify a pending domain whose record has appeared", async () => {
      const domain = await createDomain("pending")
      publishRecord(domain.hostname)

      await checkDomains()

      expect(await reload(domain.id)).toMatchObject({
        verificationStatus: "verified",
        verifiedAt: expect.any(Date),
      })
    })
  })

  describe("sad paths", () => {
    it("should leave a pending domain alone when its record is missing", async () => {
      const domain = await createDomain("pending")

      await checkDomains()

      expect(await reload(domain.id)).toMatchObject({
        verificationStatus: "pending",
        verifiedAt: null,
        failedChecks: 0,
      })
    })

    it("should keep checking other domains when one check throws", async () => {
      const error = spyOn(console, "error").mockImplementation(() => {})
      const addDomain = spyOn(testApp.domains.setup, "addDomain")
      addDomain.mockRejectedValueOnce(new Error("The provider refused"))
      const first = await createDomain("pending")
      const second = await createDomain("pending")
      publishRecord(first.hostname)
      publishRecord(second.hostname)

      await checkDomains()
      addDomain.mockRestore()
      error.mockRestore()

      expect(await reload(second.id)).toMatchObject({ verificationStatus: "verified" })
    })
  })

  describe("edge cases", () => {
    it("should not count a DNS failure against a domain", async () => {
      const domain = await createDomain("verified")
      testApp.dns.state.failure = "ESERVFAIL"

      await checkDomains()
      await checkDomains()
      await checkDomains()

      expect(await reload(domain.id)).toMatchObject({
        verificationStatus: "verified",
        failedChecks: 0,
      })
    })

    it("should demote nothing when the resolver cannot find the canary", async () => {
      const warn = spyOn(console, "warn").mockImplementation(() => {})
      const domain = await createDomain("verified")
      testApp.dns.records.delete(DNS_CANARY_NAME)

      await checkDomains()
      await checkDomains()
      await checkDomains()
      warn.mockRestore()

      expect(await reload(domain.id)).toMatchObject({
        verificationStatus: "verified",
        failedChecks: 0,
      })
    })

    it("should resume demotions once the canary answers again", async () => {
      const warn = spyOn(console, "warn").mockImplementation(() => {})
      const domain = await createDomain("verified")
      testApp.dns.records.delete(DNS_CANARY_NAME)
      await checkDomains()
      testApp.dns.records.set(DNS_CANARY_NAME, ["v=spf1 -all"])

      await checkDomains()
      await checkDomains()
      warn.mockRestore()

      expect(await reload(domain.id)).toMatchObject({ verificationStatus: "pending" })
    })

    it("should look up the canary once per run", async () => {
      await createDomain("verified")
      await createDomain("verified")
      const resolveTxt = spyOn(testApp.dns, "resolveTxt")

      await checkDomains()
      const canaryLookups = resolveTxt.mock.calls.filter(([name]) => name === DNS_CANARY_NAME)
      resolveTxt.mockRestore()

      expect(canaryLookups).toHaveLength(1)
    })

    it("should clear the failure count when the record returns", async () => {
      const domain = await createDomain("verified")

      await checkDomains()
      publishRecord(domain.hostname)
      await checkDomains()

      expect(await reload(domain.id)).toMatchObject({
        verificationStatus: "verified",
        failedChecks: 0,
      })
    })

    it("should skip a domain checked within the recheck window", async () => {
      const domain = await createDomain("verified")
      await testApp.db.domain.update({
        where: { id: domain.id },
        data: { lastCheckedAt: new Date() },
      })
      const { db, domains } = testApp

      const checked = await createDomainChecker({ db, domains })()

      expect(checked).toBe(0)
    })

    it("should skip a shared domain", async () => {
      const domain = await testApp.db.domain.create({
        data: { hostname: "slype.link", shared: true, verificationStatus: "verified" },
      })

      await checkDomains()
      await checkDomains()

      expect(await reload(domain.id)).toMatchObject({ verificationStatus: "verified" })
    })

    it("should check the domains that waited longest first", async () => {
      const older = await createDomain("verified")
      const newer = await createDomain("verified")
      await testApp.db.domain.update({
        where: { id: older.id },
        data: { lastCheckedAt: new Date("2026-11-01T00:00:00Z") },
      })
      await testApp.db.domain.update({
        where: { id: newer.id },
        data: { lastCheckedAt: new Date("2026-11-02T00:00:00Z") },
      })
      publishRecord(older.hostname)
      publishRecord(newer.hostname)
      const resolveTxt = spyOn(testApp.dns, "resolveTxt")
      const { db, domains } = testApp

      await createDomainChecker({ db, domains, batchSize: 1 })()
      const names = resolveTxt.mock.calls.map(([name]) => name)
      resolveTxt.mockRestore()

      expect(names).toEqual([
        `_slype-challenge.${older.hostname}`,
        `_slype-challenge.${newer.hostname}`,
      ])
    })

    it("should check every due domain in one run, past the batch size", async () => {
      await Promise.all([1, 2, 3, 4, 5].map(() => createDomain("pending")))
      const { db, domains } = testApp

      const checked = await createDomainChecker({ db, domains, batchSize: 2 })()
      const remaining = await db.domain.count({ where: { lastCheckedAt: null } })

      expect(checked).toBe(5)
      expect(remaining).toBe(0)
    })

    it("should never run more lookups at once than the concurrency limit", async () => {
      await Promise.all([1, 2, 3, 4, 5, 6, 7].map(() => createDomain("pending")))
      let inFlight = 0
      let highest = 0
      const resolver = {
        async resolveTxt(): Promise<string[][]> {
          inFlight += 1
          highest = Math.max(highest, inFlight)
          await Bun.sleep(5)
          inFlight -= 1

          return []
        },
      }
      const { db, domains } = testApp

      await createDomainChecker({
        db,
        domains: { ...domains, resolver },
        concurrency: 3,
      })()

      expect(highest).toBe(3)
    })

    it("should finish a run when a domain's check keeps throwing", async () => {
      const error = spyOn(console, "error").mockImplementation(() => {})
      await createDomain("pending")
      const { db, domains } = testApp
      const resolver = {
        resolveTxt: async () => [[]],
      }
      const failingDb = {
        domain: {
          findMany: db.domain.findMany.bind(db.domain),
          updateMany: () => Promise.reject(new Error("The database refused")),
        },
      } as unknown as typeof db

      const checked = await createDomainChecker({
        db: failingDb,
        domains: { ...domains, resolver },
      })()
      error.mockRestore()

      expect(checked).toBe(1)
    })
  })
  describe("the TLS server's state", () => {
    let tls: ReturnType<typeof createFakeDomainSetup>

    /** Checks every domain against the fake TLS server, however recently it was checked. */
    async function checkWithTls() {
      const { db, domains } = testApp

      await db.domain.updateMany({ data: { lastCheckedAt: null } })

      return createDomainChecker({ db, domains: { ...domains, setup: tls.setup } })()
    }

    beforeEach(() => {
      tls = createFakeDomainSetup()
    })

    it("should store a verified state for a domain the TLS server serves", async () => {
      const domain = await createDomain("verified")
      publishRecord(domain.hostname)
      tls.states.set(domain.hostname, { status: "verified", detail: null })

      await checkWithTls()

      expect(await reload(domain.id)).toMatchObject({ setupStatus: "verified", setupDetail: null })
    })

    it("should store the TLS server's reason a domain is still pending", async () => {
      const domain = await createDomain("verified")
      publishRecord(domain.hostname)
      const detail = "custom hostname does not CNAME to this zone."
      tls.states.set(domain.hostname, { status: "pending", detail })

      await checkWithTls()

      expect(await reload(domain.id)).toMatchObject({ setupStatus: "pending", setupDetail: detail })
    })

    it("should give a newly verified domain to the TLS server and store its state", async () => {
      const domain = await createDomain("pending")
      publishRecord(domain.hostname)

      await checkWithTls()

      expect(tls.states.get(domain.hostname)?.status).toBe("pending")
      expect(await reload(domain.id)).toMatchObject({
        verificationStatus: "verified",
        setupStatus: "pending",
        setupDetail: "Hostname pending, certificate initializing.",
      })
    })

    it("should add a verified domain again when the TLS server has lost it", async () => {
      const domain = await createDomain("verified")
      publishRecord(domain.hostname)

      await checkWithTls()

      expect(tls.states.has(domain.hostname)).toBe(true)
      expect(await reload(domain.id)).toMatchObject({ setupStatus: "pending" })
    })

    it("should clear the state of a domain that returns to pending", async () => {
      const warn = spyOn(console, "warn").mockImplementation(() => {})
      const domain = await createDomain("verified")
      publishRecord(domain.hostname)
      tls.states.set(domain.hostname, { status: "verified", detail: null })
      await checkWithTls()
      testApp.dns.records.clear()
      testApp.dns.records.set(DNS_CANARY_NAME, ["v=spf1 -all"])

      await checkWithTls()
      await checkWithTls()
      warn.mockRestore()

      expect(tls.states.has(domain.hostname)).toBe(false)
      expect(await reload(domain.id)).toMatchObject({
        verificationStatus: "pending",
        setupStatus: null,
        setupDetail: null,
      })
    })

    it("should keep a domain verified and its old state when the TLS server fails", async () => {
      const error = spyOn(console, "error").mockImplementation(() => {})
      const domain = await createDomain("verified")
      publishRecord(domain.hostname)
      await testApp.db.domain.update({
        where: { id: domain.id },
        data: { setupStatus: "verified" },
      })
      tls.state.failure = "Cloudflare answered 500"

      await checkWithTls()
      const logged = error.mock.calls.length
      error.mockRestore()

      expect(logged).toBe(1)
      expect(await reload(domain.id)).toMatchObject({
        verificationStatus: "verified",
        setupStatus: "verified",
      })
    })

    it("should not add a hostname for a domain that went pending after it was loaded", async () => {
      const domain = await createDomain("verified")
      await testApp.db.domain.update({
        where: { id: domain.id },
        data: { verificationStatus: "pending" },
      })

      await refreshSetupState(testApp.db, { ...testApp.domains, setup: tls.setup }, domain)

      expect(tls.states.has(domain.hostname)).toBe(false)
    })

    it("should store nothing for a setup that reports nothing, like Caddy", async () => {
      const domain = await createDomain("verified")
      publishRecord(domain.hostname)

      await checkDomains()

      expect(await reload(domain.id)).toMatchObject({ setupStatus: null, setupDetail: null })
    })
  })
})
