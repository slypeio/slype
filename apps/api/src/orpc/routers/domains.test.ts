import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test"
import type { MembershipRole } from "@slype/database/client"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { getVerificationRecord } from "../../services/domains/dns"
import { createTestApp } from "../../test-app"

interface Workspace {
  id: string
  cookie: string
}

describe.skipIf(skipWithoutPostgres)("domains", () => {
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

  /** A second user, who holds `role` in the workspace. */
  async function createMember(workspace: Workspace, role: MembershipRole) {
    sequence += 1
    const email = `member-${sequence}@acme.com`
    const { cookie } = await testApp.signUp(email)
    const { id } = await testApp.db.user.findUniqueOrThrow({ where: { email } })

    await testApp.db.membership.create({ data: { userId: id, workspaceId: workspace.id, role } })

    return cookie
  }

  function getHostname() {
    sequence += 1
    return `go-${sequence}.acme.com`
  }

  async function createDomain(workspace: Workspace, hostname = getHostname()) {
    const { status, body } = await testApp.call(
      "domains/create",
      { workspaceId: workspace.id, hostname },
      workspace.cookie,
    )

    expect(status).toBe(200)

    return { id: String(body.id), hostname }
  }

  function publishRecord(workspace: Workspace, hostname: string) {
    const { name, value } = getVerificationRecord(workspace.id, hostname)
    testApp.dns.records.set(name, [value])
  }

  async function createVerifiedDomain(workspace: Workspace) {
    const domain = await createDomain(workspace)

    publishRecord(workspace, domain.hostname)
    await testApp.call(
      "domains/verify",
      { workspaceId: workspace.id, domainId: domain.id },
      workspace.cookie,
    )

    return domain
  }

  function createLink(workspace: Workspace, domainId: string) {
    return testApp.db.link.create({
      data: {
        workspaceId: workspace.id,
        domainId,
        slug: "launch",
        destination: "https://acme.com/launch",
      },
    })
  }

  function createSharedDomain(verificationStatus: "pending" | "verified" = "verified") {
    sequence += 1

    return testApp.db.domain.create({
      data: { hostname: `shared-${sequence}.example`, shared: true, verificationStatus },
    })
  }

  function visit(url: string) {
    return testApp.handleRedirect(new Request(url))
  }

  function askTlsCheck(hostname: string, host = "http://localhost") {
    const query = new URLSearchParams({ domain: hostname })

    return testApp.app.request(`${host}/.well-known/slype/tls-check?${query}`)
  }

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  beforeEach(() => {
    testApp.dns.records.clear()
    testApp.dns.state.failure = undefined
  })

  afterAll(async () => {
    await testApp?.drop()
  })

  describe("create", () => {
    it("should add a pending domain with its DNS record", async () => {
      const workspace = await createWorkspace()
      const hostname = getHostname()

      const { status, body } = await testApp.call(
        "domains/create",
        {
          workspaceId: workspace.id,
          hostname: hostname.toUpperCase(),
          rootUrl: "https://acme.com",
          notFoundUrl: "https://acme.com/404",
        },
        workspace.cookie,
      )

      expect(status).toBe(200)
      expect(body).toMatchObject({
        hostname,
        verificationStatus: "pending",
        isDnsLost: false,
        rootUrl: "https://acme.com",
        notFoundUrl: "https://acme.com/404",
        record: getVerificationRecord(workspace.id, hostname),
        // A self-hosted owner points the hostname at their own server, so there is no fixed record.
        routing: null,
      })
    })

    it("should serve nothing from a pending domain", async () => {
      const workspace = await createWorkspace()
      const hostname = getHostname()
      await testApp.call(
        "domains/create",
        { workspaceId: workspace.id, hostname, rootUrl: "https://acme.com" },
        workspace.cookie,
      )

      const response = await visit(`http://${hostname}/`)

      expect(response.status).toBe(404)
    })

    it("should refuse an invalid hostname", async () => {
      const workspace = await createWorkspace()

      const { status } = await testApp.call(
        "domains/create",
        { workspaceId: workspace.id, hostname: "https://go.acme.com/launch" },
        workspace.cookie,
      )

      expect(status).toBe(400)
    })

    it("should refuse a root URL that is not http or https", async () => {
      const workspace = await createWorkspace()

      const { status } = await testApp.call(
        "domains/create",
        { workspaceId: workspace.id, hostname: getHostname(), rootUrl: "javascript:alert(1)" },
        workspace.cookie,
      )

      expect(status).toBe(400)
    })

    it("should refuse the dashboard's hostname", async () => {
      const workspace = await createWorkspace()

      const { status } = await testApp.call(
        "domains/create",
        { workspaceId: workspace.id, hostname: "APP.slype.example" },
        workspace.cookie,
      )

      expect(status).toBe(400)
    })

    it("should refuse a member", async () => {
      const workspace = await createWorkspace()
      const cookie = await createMember(workspace, "member")

      const { status } = await testApp.call(
        "domains/create",
        { workspaceId: workspace.id, hostname: getHostname() },
        cookie,
      )

      expect(status).toBe(403)
    })

    it("should refuse a hostname the workspace already has, in any case", async () => {
      const workspace = await createWorkspace()
      const { hostname } = await createDomain(workspace)

      const { status } = await testApp.call(
        "domains/create",
        { workspaceId: workspace.id, hostname: hostname.toUpperCase() },
        workspace.cookie,
      )

      expect(status).toBe(409)
    })

    it("should refuse a hostname verified by another workspace, even with proof", async () => {
      const owner = await createWorkspace()
      const other = await createWorkspace()
      const { hostname } = await createVerifiedDomain(owner)
      publishRecord(other, hostname)

      const { status } = await testApp.call(
        "domains/create",
        { workspaceId: other.id, hostname },
        other.cookie,
      )

      expect(status).toBe(409)
    })
  })

  describe("taking over a pending claim", () => {
    it("should answer with the record to publish while there is no proof", async () => {
      const squatter = await createWorkspace()
      const owner = await createWorkspace()
      const { hostname } = await createDomain(squatter)

      const { status, body } = await testApp.call(
        "domains/create",
        { workspaceId: owner.id, hostname },
        owner.cookie,
      )

      expect(status).toBe(409)
      expect(body.data).toEqual({ record: getVerificationRecord(owner.id, hostname) })
    })

    it("should not accept the holder's record as proof", async () => {
      const squatter = await createWorkspace()
      const owner = await createWorkspace()
      const { hostname } = await createDomain(squatter)
      publishRecord(squatter, hostname)

      const { status } = await testApp.call(
        "domains/create",
        { workspaceId: owner.id, hostname },
        owner.cookie,
      )

      expect(status).toBe(409)
    })

    it("should give the hostname to the workspace that proves DNS ownership", async () => {
      const squatter = await createWorkspace()
      const owner = await createWorkspace()
      const { id, hostname } = await createDomain(squatter)
      await createLink(squatter, id)
      const key = await testApp.createKey(
        { cookie: squatter.cookie, workspaceId: squatter.id },
        { domainId: id },
      )
      const path = `/workspaces/${squatter.id}/links`
      expect((await testApp.rest("GET", path, { key })).status).toBe(200)
      publishRecord(owner, hostname)

      const { status, body } = await testApp.call(
        "domains/create",
        { workspaceId: owner.id, hostname, rootUrl: "https://acme.com" },
        owner.cookie,
      )
      const squatterDomains = await testApp.call<unknown[]>(
        "domains/list",
        { workspaceId: squatter.id },
        squatter.cookie,
      )
      const response = await visit(`http://${hostname}/`)
      const squatterLink = await visit(`http://${hostname}/launch`)

      expect(status).toBe(200)
      expect(body).toMatchObject({ hostname, verificationStatus: "verified" })
      expect(squatterDomains.body).toEqual([])
      expect(response.status).toBe(302)
      expect(squatterLink.status).toBe(404)
      expect((await testApp.rest("GET", path, { key })).status).toBe(401)
    })

    it("should refuse to take over a once-verified domain, even with proof", async () => {
      const previousOwner = await createWorkspace()
      const other = await createWorkspace()
      const { id, hostname } = await createVerifiedDomain(previousOwner)
      const link = await createLink(previousOwner, id)
      await testApp.db.domain.update({ where: { id }, data: { verificationStatus: "pending" } })
      publishRecord(other, hostname)

      const { status, body } = await testApp.call(
        "domains/create",
        { workspaceId: other.id, hostname },
        other.cookie,
      )
      const domain = await testApp.db.domain.findUnique({ where: { id } })
      const remainingLink = await testApp.db.link.findUnique({ where: { id: link.id } })

      expect(status).toBe(409)
      expect(body.message).toBe(
        "That domain belongs to another workspace, which must delete it first.",
      )
      expect(body.data).toBeUndefined()
      expect(domain?.workspaceId).toBe(previousOwner.id)
      expect(remainingLink).not.toBeNull()
    })

    it("should keep the claim when DNS fails", async () => {
      const squatter = await createWorkspace()
      const owner = await createWorkspace()
      const { id, hostname } = await createDomain(squatter)
      testApp.dns.state.failure = "ETIMEOUT"

      await testApp.call("domains/create", { workspaceId: owner.id, hostname }, owner.cookie)
      const domain = await testApp.db.domain.findUnique({ where: { id } })

      expect(domain?.workspaceId).toBe(squatter.id)
    })
  })

  describe("verify", () => {
    it("should verify a domain whose record is published", async () => {
      const workspace = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      publishRecord(workspace, hostname)

      const { body } = await testApp.call(
        "domains/verify",
        { workspaceId: workspace.id, domainId: id },
        workspace.cookie,
      )

      expect(body).toMatchObject({ verificationStatus: "verified", check: "found" })
    })

    it("should leave a domain pending when its record is missing", async () => {
      const workspace = await createWorkspace()
      const { id } = await createDomain(workspace)

      const { body } = await testApp.call(
        "domains/verify",
        { workspaceId: workspace.id, domainId: id },
        workspace.cookie,
      )

      expect(body).toMatchObject({ verificationStatus: "pending", check: "missing" })
    })

    it("should report a DNS failure as unknown", async () => {
      const workspace = await createWorkspace()
      const { id } = await createDomain(workspace)
      testApp.dns.state.failure = "ESERVFAIL"

      const { body } = await testApp.call(
        "domains/verify",
        { workspaceId: workspace.id, domainId: id },
        workspace.cookie,
      )

      expect(body).toMatchObject({ verificationStatus: "pending", check: "unknown" })
    })

    it("should clear the cached domain, so redirects start at once", async () => {
      const workspace = await createWorkspace()
      const hostname = getHostname()
      const { body } = await testApp.call(
        "domains/create",
        { workspaceId: workspace.id, hostname, rootUrl: "https://acme.com" },
        workspace.cookie,
      )
      const before = await visit(`http://${hostname}/`)
      publishRecord(workspace, hostname)

      await testApp.call(
        "domains/verify",
        { workspaceId: workspace.id, domainId: body.id },
        workspace.cookie,
      )
      const after = await visit(`http://${hostname}/`)

      expect(before.status).toBe(404)
      expect(after.status).toBe(302)
    })

    it("should answer 404 for another workspace's domain", async () => {
      const workspace = await createWorkspace()
      const other = await createWorkspace()
      const { id } = await createDomain(other)

      const { status } = await testApp.call(
        "domains/verify",
        { workspaceId: workspace.id, domainId: id },
        workspace.cookie,
      )

      expect(status).toBe(404)
    })

    it("should stay verified on a repeated call with the record gone", async () => {
      const workspace = await createWorkspace()
      const { id } = await createVerifiedDomain(workspace)
      testApp.dns.records.clear()

      const { body } = await testApp.call(
        "domains/verify",
        { workspaceId: workspace.id, domainId: id },
        workspace.cookie,
      )

      expect(body).toMatchObject({ verificationStatus: "verified" })
    })
  })

  describe("list and get", () => {
    it("should list only the workspace's domains, with their link counts", async () => {
      const workspace = await createWorkspace()
      const other = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      await createDomain(other)
      await createLink(workspace, id)

      const { body } = await testApp.call<unknown[]>(
        "domains/list",
        { workspaceId: workspace.id },
        workspace.cookie,
      )

      expect(body).toMatchObject([{ id, hostname, linkCount: 1 }])
    })

    it("should let a member read a domain", async () => {
      const workspace = await createWorkspace()
      const { id, hostname } = await createDomain(workspace)
      const cookie = await createMember(workspace, "member")

      const { body } = await testApp.call(
        "domains/get",
        { workspaceId: workspace.id, domainId: id },
        cookie,
      )

      expect(body).toMatchObject({ id, hostname, linkCount: 0 })
    })

    it("should flag a domain that lost its DNS record", async () => {
      const workspace = await createWorkspace()
      const { id } = await createVerifiedDomain(workspace)
      await testApp.db.domain.update({
        where: { id },
        data: { verificationStatus: "pending" },
      })

      const { body } = await testApp.call(
        "domains/get",
        { workspaceId: workspace.id, domainId: id },
        workspace.cookie,
      )

      expect(body).toMatchObject({ verificationStatus: "pending", isDnsLost: true })
    })

    it("should keep shared domains out of the workspace's list", async () => {
      const workspace = await createWorkspace()
      const { id } = await createSharedDomain()
      await createLink(workspace, id)

      const { body } = await testApp.call<unknown[]>(
        "domains/list",
        { workspaceId: workspace.id },
        workspace.cookie,
      )

      expect(body).toEqual([])
    })

    it("should answer 403 to a stranger", async () => {
      const workspace = await createWorkspace()
      const other = await createWorkspace()

      const { status } = await testApp.call(
        "domains/list",
        { workspaceId: workspace.id },
        other.cookie,
      )

      expect(status).toBe(403)
    })
  })

  describe("reorder", () => {
    async function listIds(workspace: Workspace, procedure = "domains/list") {
      const { body } = await testApp.call<{ id: string }[]>(
        procedure,
        { workspaceId: workspace.id },
        workspace.cookie,
      )

      return body.map(domain => domain.id)
    }

    it("should list domains in the saved order, in both lists", async () => {
      const workspace = await createWorkspace()
      const first = await createVerifiedDomain(workspace)
      const second = await createVerifiedDomain(workspace)
      const third = await createVerifiedDomain(workspace)
      const order = [third.id, first.id, second.id]

      const { status } = await testApp.call(
        "domains/reorder",
        { workspaceId: workspace.id, domainIds: order },
        workspace.cookie,
      )

      expect(status).toBe(200)
      expect(await listIds(workspace)).toEqual(order)
      // Shared domains from other tests follow the workspace's own, so only those are compared.
      const forLinks = await listIds(workspace, "domains/listForLinks")
      expect(forLinks.slice(0, order.length)).toEqual(order)
    })

    it("should list a domain added after a reorder last", async () => {
      const workspace = await createWorkspace()
      const first = await createDomain(workspace)
      const second = await createDomain(workspace)
      await testApp.call(
        "domains/reorder",
        { workspaceId: workspace.id, domainIds: [second.id, first.id] },
        workspace.cookie,
      )

      const added = await createDomain(workspace)

      expect(await listIds(workspace)).toEqual([second.id, first.id, added.id])
    })

    it("should keep shared domains after the workspace's own", async () => {
      const workspace = await createWorkspace()
      const shared = await createSharedDomain()
      const own = await createVerifiedDomain(workspace)
      await testApp.call(
        "domains/reorder",
        { workspaceId: workspace.id, domainIds: [own.id] },
        workspace.cookie,
      )

      const ids = await listIds(workspace, "domains/listForLinks")

      expect(ids.indexOf(own.id)).toBeLessThan(ids.indexOf(shared.id))
    })

    it("should leave another workspace's domain alone", async () => {
      const workspace = await createWorkspace()
      const other = await createWorkspace()
      const theirs = await createDomain(other)

      await testApp.call(
        "domains/reorder",
        { workspaceId: workspace.id, domainIds: [theirs.id] },
        workspace.cookie,
      )
      const domain = await testApp.db.domain.findUniqueOrThrow({ where: { id: theirs.id } })

      expect(domain.position).toBeNull()
    })

    it("should refuse a member", async () => {
      const workspace = await createWorkspace()
      const { id } = await createDomain(workspace)
      const cookie = await createMember(workspace, "member")

      const { status } = await testApp.call(
        "domains/reorder",
        { workspaceId: workspace.id, domainIds: [id] },
        cookie,
      )

      expect(status).toBe(403)
    })
  })

  describe("update", () => {
    it("should change the root URL, and clear the cached domain", async () => {
      const workspace = await createWorkspace()
      const { id, hostname } = await createVerifiedDomain(workspace)
      await testApp.call(
        "domains/update",
        { workspaceId: workspace.id, domainId: id, rootUrl: "https://acme.com/old" },
        workspace.cookie,
      )
      await visit(`http://${hostname}/`)

      await testApp.call(
        "domains/update",
        { workspaceId: workspace.id, domainId: id, rootUrl: "https://acme.com/new" },
        workspace.cookie,
      )
      const response = await visit(`http://${hostname}/`)

      expect(response.headers.get("location")).toBe("https://acme.com/new")
    })

    it("should clear a URL with null and leave an omitted one alone", async () => {
      const workspace = await createWorkspace()
      const { id } = await createDomain(workspace)
      await testApp.call(
        "domains/update",
        {
          workspaceId: workspace.id,
          domainId: id,
          rootUrl: "https://acme.com",
          notFoundUrl: "https://acme.com/404",
        },
        workspace.cookie,
      )

      const { body } = await testApp.call(
        "domains/update",
        { workspaceId: workspace.id, domainId: id, rootUrl: null },
        workspace.cookie,
      )

      expect(body).toMatchObject({ rootUrl: null, notFoundUrl: "https://acme.com/404" })
    })

    it("should answer 404 for another workspace's domain", async () => {
      const workspace = await createWorkspace()
      const other = await createWorkspace()
      const { id } = await createDomain(other)

      const { status } = await testApp.call(
        "domains/update",
        { workspaceId: workspace.id, domainId: id, rootUrl: "https://evil.example" },
        workspace.cookie,
      )

      expect(status).toBe(404)
    })
  })

  describe("update after a delete", () => {
    it("should answer 404 for a domain that was deleted", async () => {
      const workspace = await createWorkspace()
      const { id } = await createDomain(workspace)
      await testApp.db.domain.delete({ where: { id } })

      const { status } = await testApp.call(
        "domains/update",
        { workspaceId: workspace.id, domainId: id, rootUrl: "https://acme.com" },
        workspace.cookie,
      )

      expect(status).toBe(404)
    })
  })

  describe("delete", () => {
    it("should delete a domain with its links once the hostname is confirmed", async () => {
      const workspace = await createWorkspace()
      const { id, hostname } = await createVerifiedDomain(workspace)
      const link = await createLink(workspace, id)
      await visit(`http://${hostname}/`)

      const { status } = await testApp.call(
        "domains/delete",
        { workspaceId: workspace.id, domainId: id, confirmHostname: hostname.toUpperCase() },
        workspace.cookie,
      )
      const remainingLink = await testApp.db.link.findUnique({ where: { id: link.id } })
      const response = await visit(`http://${hostname}/launch`)

      expect(status).toBe(200)
      expect(remainingLink).toBeNull()
      expect(response.status).toBe(404)
    })

    it("should keep the domain when the confirmation does not match", async () => {
      const workspace = await createWorkspace()
      const { id } = await createDomain(workspace)

      const { status } = await testApp.call(
        "domains/delete",
        { workspaceId: workspace.id, domainId: id, confirmHostname: "other.acme.com" },
        workspace.cookie,
      )
      const domain = await testApp.db.domain.findUnique({ where: { id } })

      expect(status).toBe(400)
      expect(domain).not.toBeNull()
    })

    it("should refuse a call with no confirmation", async () => {
      const workspace = await createWorkspace()
      const { id } = await createDomain(workspace)

      const { status } = await testApp.call(
        "domains/delete",
        { workspaceId: workspace.id, domainId: id },
        workspace.cookie,
      )

      expect(status).toBe(400)
    })

    it("should answer 404 for another workspace's domain", async () => {
      const workspace = await createWorkspace()
      const other = await createWorkspace()
      const { id, hostname } = await createDomain(other)

      const { status } = await testApp.call(
        "domains/delete",
        { workspaceId: workspace.id, domainId: id, confirmHostname: hostname },
        workspace.cookie,
      )

      expect(status).toBe(404)
    })
  })

  describe("deleting the workspace", () => {
    it("should stop its domains at once, even when they are cached", async () => {
      const workspace = await createWorkspace()
      const { id, hostname } = await createVerifiedDomain(workspace)
      await createLink(workspace, id)
      const removeDomain = spyOn(testApp.domains.setup, "removeDomain")
      const before = await visit(`http://${hostname}/launch`)

      const { status } = await testApp.call(
        "workspaces/delete",
        { workspaceId: workspace.id },
        workspace.cookie,
      )
      const after = await visit(`http://${hostname}/launch`)
      const calls = removeDomain.mock.calls
      removeDomain.mockRestore()

      expect(before.status).toBe(302)
      expect(status).toBe(200)
      expect(after.status).toBe(404)
      expect(calls).toEqual([[hostname]])
    })
  })

  describe("the TLS check", () => {
    it("should answer yes for a verified domain", async () => {
      const workspace = await createWorkspace()
      const { hostname } = await createVerifiedDomain(workspace)

      const response = await askTlsCheck(hostname)

      expect(response.status).toBe(200)
    })

    it("should answer yes in any case and with a trailing dot", async () => {
      const workspace = await createWorkspace()
      const { hostname } = await createVerifiedDomain(workspace)

      const response = await askTlsCheck(`${hostname.toUpperCase()}.`)

      expect(response.status).toBe(200)
    })

    it("should answer no for a pending domain", async () => {
      const workspace = await createWorkspace()
      const { hostname } = await createDomain(workspace)

      const response = await askTlsCheck(hostname)

      expect(response.status).toBe(404)
    })

    it("should answer the same for a pending domain and an unknown hostname", async () => {
      const workspace = await createWorkspace()
      const { hostname } = await createDomain(workspace)

      const pending = await askTlsCheck(hostname)
      const unknown = await askTlsCheck("unknown.acme.com")

      expect(unknown.status).toBe(pending.status)
      expect(await unknown.text()).toBe(await pending.text())
    })

    it("should answer no as soon as a domain returns to pending", async () => {
      const workspace = await createWorkspace()
      const { id, hostname } = await createVerifiedDomain(workspace)
      await askTlsCheck(hostname)
      await testApp.db.domain.update({ where: { id }, data: { verificationStatus: "pending" } })

      const response = await askTlsCheck(hostname)

      expect(response.status).toBe(404)
    })

    it("should answer 400 with no domain", async () => {
      const response = await testApp.app.request("/.well-known/slype/tls-check")

      expect(response.status).toBe(400)
    })

    it("should answer 400 for a value that is not a hostname", async () => {
      const response = await askTlsCheck("go.acme.com/../admin")

      expect(response.status).toBe(400)
    })
  })

  describe("listForLinks", () => {
    it("should offer the workspace's domains first, then verified shared domains", async () => {
      const workspace = await createWorkspace()
      const other = await createWorkspace()
      const own = await createDomain(workspace)
      const foreign = await createDomain(other)
      const shared = await createSharedDomain()
      const pendingShared = await createSharedDomain("pending")

      const { body } = await testApp.call<Record<string, unknown>[]>(
        "domains/listForLinks",
        { workspaceId: workspace.id },
        workspace.cookie,
      )
      const ids = body.map(domain => domain.id)

      expect(body[0]).toMatchObject({ id: own.id, verificationStatus: "pending", shared: false })
      expect(body).toContainEqual({
        id: shared.id,
        hostname: shared.hostname,
        verificationStatus: "verified",
        shared: true,
      })
      expect(ids).not.toContain(foreign.id)
      expect(ids).not.toContain(pendingShared.id)
      expect(body.slice(1).every(domain => domain.shared)).toBe(true)
    })

    it("should offer a shared domain to a workspace with no domain of its own", async () => {
      const workspace = await createWorkspace()
      const shared = await createSharedDomain()

      const { body } = await testApp.call<{ id: string }[]>(
        "domains/listForLinks",
        { workspaceId: workspace.id },
        workspace.cookie,
      )

      expect(body.map(domain => domain.id)).toContain(shared.id)
    })

    it("should answer 403 to a stranger", async () => {
      const workspace = await createWorkspace()
      const other = await createWorkspace()

      const { status } = await testApp.call(
        "domains/listForLinks",
        { workspaceId: workspace.id },
        other.cookie,
      )

      expect(status).toBe(403)
    })
  })
})
