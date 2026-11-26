import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { getVerificationRecord } from "../../services/domains/dns"
import { createFakeDomainSetup } from "../../services/domains/test-domain-setup"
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

  async function createDomain(workspace: Workspace) {
    sequence += 1
    const hostname = `go-${sequence}.acme.com`
    const { body } = await testApp.call(
      "domains/create",
      { workspaceId: workspace.id, hostname },
      workspace.cookie,
    )

    return { id: String(body.id), hostname, body }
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

      await testApp.call(
        "domains/delete",
        { workspaceId: workspace.id, domainId: id, confirmHostname: hostname },
        workspace.cookie,
      )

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
  })
})
