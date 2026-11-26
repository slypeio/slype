import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createDomainChecker } from "../../jobs/domain-checker"
import { createSetupReconciler } from "../../jobs/setup-reconciler"
import { getVerificationRecord } from "../../services/domains/dns"
import { createFakeDomainSetup } from "../../services/domains/test-domain-setup"
import {
  deleteDomainRow,
  getSetupFailureDetail,
  removeFromSetup,
} from "../../services/domains/verification"
import { createTestApp } from "../../test-app"

interface Workspace {
  id: string
  cookie: string
}

const CNAME_TARGET = "cname.slype.example"

/** The domain procedures on an instance whose TLS server reports state, as Cloudflare for SaaS does. */
describe.skipIf(skipWithoutPostgres)("domains with a TLS server that reports state", () => {
  const tls = createFakeDomainSetup()
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let sequence = 0

  async function createWorkspace(): Promise<Workspace> {
    sequence += 1
    const { cookie } = await testApp.signUp(`owner-${sequence}@acme.com`)
    const { body } = await testApp.call(
      "workspaces/create",
      { name: "Acme", slug: `acme-${sequence}` },
      cookie,
    )

    return { id: String(body.id), cookie }
  }

  async function createDomain(workspace: Workspace, hostname = getHostname()) {
    const { status, body } = await testApp.call(
      "domains/create",
      { workspaceId: workspace.id, hostname },
      workspace.cookie,
    )

    return { id: String(body.id), hostname, status, body }
  }

  function getHostname() {
    sequence += 1

    return `go-${sequence}.acme.com`
  }

  function deleteDomain(workspace: Workspace, domainId: string, hostname: string) {
    return testApp.call(
      "domains/delete",
      { workspaceId: workspace.id, domainId, confirmHostname: hostname },
      workspace.cookie,
    )
  }

  /** Runs the background check over every domain, however recently it was checked. */
  async function checkDomains() {
    const { db, domains } = testApp

    await db.domain.updateMany({ data: { lastCheckedAt: null } })

    return createDomainChecker({ db, domains })()
  }

  /** Runs the cleanup twice, because it deletes only what two runs in a row found. */
  async function reconcileTwice() {
    const { db, domains } = testApp
    const reconcile = createSetupReconciler({ db, domains })

    await reconcile()

    return reconcile()
  }

  function verify(workspace: Workspace, domainId: string) {
    return testApp.call("domains/verify", { workspaceId: workspace.id, domainId }, workspace.cookie)
  }

  function publishRecord(workspace: Workspace, hostname: string) {
    const { name, value } = getVerificationRecord(workspace.id, hostname)
    testApp.dns.records.set(name, [value])
  }

  beforeAll(async () => {
    testApp = await createTestApp({ domainSetup: tls.setup })
  }, 60_000)

  beforeEach(() => {
    testApp.dns.records.clear()
    tls.states.clear()
    tls.state.failure = undefined
    tls.state.addFailure = undefined
  })

  afterAll(async () => {
    await testApp?.drop()
  })

  describe("happy paths", () => {
    it("should show the CNAME record for a pending domain, with no status yet", async () => {
      const workspace = await createWorkspace()
      const { hostname, body } = await createDomain(workspace)

      expect(body).toMatchObject({
        routing: {
          record: { type: "CNAME", name: hostname, value: CNAME_TARGET },
          status: null,
          detail: null,
        },
      })
      expect(tls.states.has(hostname)).toBe(false)
    })

    it("should add a verified domain to the TLS server and report its status", async () => {
      const workspace = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      publishRecord(workspace, hostname)

      const { body } = await verify(workspace, id)

      expect(body).toMatchObject({
        verificationStatus: "verified",
        check: "found",
        routing: { status: "pending", detail: "Hostname pending, certificate initializing." },
      })
      expect(tls.states.has(hostname)).toBe(true)
    })

    it("should ask the TLS server again when a verified domain is checked", async () => {
      const workspace = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      publishRecord(workspace, hostname)
      await verify(workspace, id)
      tls.states.set(hostname, { status: "verified", detail: null })

      const { body } = await verify(workspace, id)

      expect(body).toMatchObject({ routing: { status: "verified", detail: null } })
    })

    it("should remove a deleted domain from the TLS server", async () => {
      const workspace = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      publishRecord(workspace, hostname)
      await verify(workspace, id)

      await deleteDomain(workspace, id, hostname)

      expect(tls.states.has(hostname)).toBe(false)
    })
  })

  describe("sad paths", () => {
    it("should still verify a domain when the TLS server's status cannot be read", async () => {
      const error = spyOn(console, "error").mockImplementation(() => {})
      const workspace = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      publishRecord(workspace, hostname)
      await verify(workspace, id)
      tls.state.failure = "Cloudflare answered 500"

      const { status, body } = await verify(workspace, id)
      error.mockRestore()

      expect(status).toBe(200)
      expect(body).toMatchObject({ verificationStatus: "verified", routing: { status: "pending" } })
    })
    it("should verify a domain when the TLS server refuses it, and add it at the next check", async () => {
      const error = spyOn(console, "error").mockImplementation(() => {})
      const workspace = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      publishRecord(workspace, hostname)
      tls.state.failure = "Cloudflare answered 429"

      const { status, body } = await verify(workspace, id)
      tls.state.failure = undefined
      await checkDomains()
      const { body: after } = await testApp.call(
        "domains/get",
        { workspaceId: workspace.id, domainId: id },
        workspace.cookie,
      )
      error.mockRestore()

      expect(status).toBe(200)
      expect(body).toMatchObject({
        verificationStatus: "verified",
        check: "found",
        routing: {
          status: "pending",
          detail: getSetupFailureDetail(1, "Cloudflare answered 429."),
        },
      })
      expect(tls.states.has(hostname)).toBe(true)
      expect(after).toMatchObject({
        routing: { status: "pending", detail: "Hostname pending, certificate initializing." },
      })
    })

    it("should take over a claim when the TLS server refuses the hostname", async () => {
      const error = spyOn(console, "error").mockImplementation(() => {})
      const squatter = await createWorkspace()
      const owner = await createWorkspace()
      const hostname = getHostname()
      await createDomain(squatter, hostname)
      publishRecord(owner, hostname)
      tls.state.failure = "Cloudflare timed out"

      const { status, body } = await createDomain(owner, hostname)
      error.mockRestore()

      expect(status).toBe(200)
      expect(body).toMatchObject({
        verificationStatus: "verified",
        routing: { status: "pending", detail: getSetupFailureDetail(1, "Cloudflare timed out.") },
      })
    })

    it("should delete a domain when the TLS server refuses, and reconcile the hostname later", async () => {
      const error = spyOn(console, "error").mockImplementation(() => {})
      const warn = spyOn(console, "warn").mockImplementation(() => {})
      const workspace = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      publishRecord(workspace, hostname)
      await verify(workspace, id)
      tls.state.failure = "Cloudflare answered 503"

      const { status } = await deleteDomain(workspace, id, hostname)
      const isLeftOver = tls.states.has(hostname)
      tls.state.failure = undefined
      const deleted = await reconcileTwice()
      error.mockRestore()
      warn.mockRestore()

      expect(status).toBe(200)
      expect(await testApp.db.domain.count({ where: { id } })).toBe(0)
      expect(isLeftOver).toBe(true)
      expect(deleted).toBe(1)
      expect(tls.states.has(hostname)).toBe(false)
    })

    it("should delete a workspace when the TLS server refuses its hostnames", async () => {
      const error = spyOn(console, "error").mockImplementation(() => {})
      const workspace = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      publishRecord(workspace, hostname)
      await verify(workspace, id)
      tls.state.failure = "Cloudflare answered 503"

      const { status } = await testApp.call(
        "workspaces/delete",
        { workspaceId: workspace.id },
        workspace.cookie,
      )
      error.mockRestore()

      expect(status).toBe(200)
      expect(await testApp.db.domain.count({ where: { id } })).toBe(0)
    })
  })

  describe("edge cases", () => {
    it("should count refusals and stop promising a retry after a few", async () => {
      const error = spyOn(console, "error").mockImplementation(() => {})
      const workspace = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      publishRecord(workspace, hostname)
      tls.state.addFailure = "Cloudflare answered 1414: Hostname is prohibited"

      await verify(workspace, id)
      await checkDomains()
      await checkDomains()
      const { body: refused } = await testApp.call(
        "domains/get",
        { workspaceId: workspace.id, domainId: id },
        workspace.cookie,
      )
      tls.state.addFailure = undefined
      await checkDomains()
      const row = await testApp.db.domain.findUniqueOrThrow({ where: { id } })
      error.mockRestore()

      expect(refused).toMatchObject({
        routing: {
          status: "pending",
          detail:
            "Setup failed 3 times in a row: Cloudflare answered 1414: Hostname is prohibited. Check the CNAME record, then check the status again.",
        },
      })
      expect(row).toMatchObject({ setupFailures: 0, setupStatus: "pending" })
      expect(row.setupDetail).toBe("Hostname pending, certificate initializing.")
    })

    it("should leave the hostname alone when a delete finds its row already gone", async () => {
      const workspace = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      publishRecord(workspace, hostname)
      await verify(workspace, id)
      // Another request deleted the row first, and the hostname was handed out again since.
      await testApp.db.domain.delete({ where: { id } })
      const removeDomain = spyOn(tls.setup, "removeDomain")

      const isDeleted = await deleteDomainRow(testApp.db, testApp.domains, {
        id,
        workspaceId: workspace.id,
        hostname,
      })
      const calls = removeDomain.mock.calls.length
      removeDomain.mockRestore()

      expect(isDeleted).toBe(false)
      expect(calls).toBe(0)
      expect(tls.states.has(hostname)).toBe(true)
    })

    it("should keep a hostname another workspace verified before the removal ran", async () => {
      const other = await createWorkspace()
      const { id, hostname } = await createDomain(other)
      publishRecord(other, hostname)
      await verify(other, id)

      // A removal for a row that is gone, which arrives after the new owner's hostname was added.
      await removeFromSetup(testApp.db, testApp.domains, hostname)

      expect(tls.states.has(hostname)).toBe(true)
    })
  })
})
