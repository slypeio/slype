import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@wend/database/test-database"
import { hashApiKey } from "~/server/api-keys"
import { createTestApp } from "~/server/test-app"

describe.skipIf(skipWithoutPostgres)("API keys", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  async function addUser(workspaceId: string, role: "admin" | "member") {
    const email = `${crypto.randomUUID()}@acme.com`
    const { cookie } = await testApp.signUp(email)
    const { id: userId } = await testApp.db.user.findUniqueOrThrow({ where: { email } })

    await testApp.db.membership.create({ data: { workspaceId, userId, role } })

    return cookie
  }

  describe("happy paths", () => {
    it("should store only the hash of a new key", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()

      const { status, body } = await testApp.call<{ id: string; key: string }>(
        "apiKeys/create",
        { workspaceId, name: "Deploy script", scopes: ["links:read"] },
        cookie,
      )
      const stored = await testApp.db.apiKey.findUniqueOrThrow({ where: { id: body.id } })

      expect(status).toBe(200)
      expect(body.key).toStartWith("wend_")
      expect(stored.hashedKey).toBe(hashApiKey(body.key))
      expect(JSON.stringify(stored)).not.toContain(body.key)
    })

    it("should list keys without their hashes", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      await testApp.createKey({ cookie, workspaceId }, { scopes: ["tags:read"] })

      const { body } = await testApp.call<Record<string, unknown>[]>(
        "apiKeys/list",
        { workspaceId },
        cookie,
      )

      expect(body).toMatchObject([{ name: "Deploy script", scopes: ["tags:read"], domainId: null }])
      expect(body[0]).not.toContainKey("hashedKey")
      expect(body[0]).not.toContainKey("key")
    })

    it("should let a key limited to the workspace's own domain be created", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const domain = await testApp.createDomain(workspaceId)

      const { status, body } = await testApp.call(
        "apiKeys/create",
        { workspaceId, name: "Blog", scopes: ["links:read"], domainId: domain.id },
        cookie,
      )

      expect(status).toBe(200)
      expect(body.domainId).toBe(domain.id)
    })

    it("should answer 401 for a key after it is revoked", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const key = await testApp.createKey({ cookie, workspaceId })
      const path = `/workspaces/${workspaceId}/links`
      const { id: apiKeyId } = await testApp.db.apiKey.findUniqueOrThrow({
        where: { hashedKey: hashApiKey(key) },
      })

      const before = await testApp.rest("GET", path, { key })
      const revoked = await testApp.call("apiKeys/revoke", { workspaceId, apiKeyId }, cookie)
      const after = await testApp.rest("GET", path, { key })

      expect(before.status).toBe(200)
      expect(revoked.status).toBe(200)
      expect(after.status).toBe(401)
    })
  })

  describe("sad paths", () => {
    it("should answer 403 to a member and allow an admin", async () => {
      const { workspaceId } = await testApp.createOwner()
      const input = { workspaceId, name: "Deploy script", scopes: ["links:read"] }

      const member = await testApp.call(
        "apiKeys/create",
        input,
        await addUser(workspaceId, "member"),
      )
      const admin = await testApp.call("apiKeys/create", input, await addUser(workspaceId, "admin"))

      expect(member.status).toBe(403)
      expect(admin.status).toBe(200)
    })

    it("should answer 403 when the domain limit names another workspace's domain", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const other = await testApp.createOwner()
      const domain = await testApp.createDomain(other.workspaceId)

      const { status } = await testApp.call(
        "apiKeys/create",
        { workspaceId, name: "Stolen", scopes: ["links:read"], domainId: domain.id },
        cookie,
      )

      expect(status).toBe(403)
      expect(await testApp.db.apiKey.count({ where: { workspaceId } })).toBe(0)
    })

    it("should answer 403 when the domain limit names a shared domain", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const domain = await testApp.createDomain(null, true)

      const { status } = await testApp.call(
        "apiKeys/create",
        { workspaceId, name: "Shared", scopes: ["links:read"], domainId: domain.id },
        cookie,
      )

      expect(status).toBe(403)
    })

    it("should answer 404 when revoking another workspace's key", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const other = await testApp.createOwner()
      const key = await testApp.createKey(other)
      const { id: apiKeyId } = await testApp.db.apiKey.findUniqueOrThrow({
        where: { hashedKey: hashApiKey(key) },
      })

      const { status } = await testApp.call("apiKeys/revoke", { workspaceId, apiKeyId }, cookie)

      expect(status).toBe(404)
      expect(await testApp.db.apiKey.count({ where: { id: apiKeyId } })).toBe(1)
    })

    it("should reject an unknown scope and an empty scope list", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const input = { workspaceId, name: "Deploy script" }

      const unknown = await testApp.call("apiKeys/create", { ...input, scopes: ["admin"] }, cookie)
      const empty = await testApp.call("apiKeys/create", { ...input, scopes: [] }, cookie)

      expect(unknown.status).toBe(400)
      expect(empty.status).toBe(400)
    })

    it("should not let an API key manage API keys", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const key = await testApp.createKey({ cookie, workspaceId })

      const response = await testApp.app.request("/api/rpc/apiKeys/create", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": "orpc",
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          json: { workspaceId, name: "Wider", scopes: ["links:write"] },
          meta: [],
        }),
      })

      expect(response.status).toBe(401)
    })
  })

  describe("edge cases", () => {
    it("should store repeated scopes once", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()

      const { body } = await testApp.call(
        "apiKeys/create",
        { workspaceId, name: "Deploy script", scopes: ["links:read", "links:read"] },
        cookie,
      )

      expect(body.scopes).toEqual(["links:read"])
    })

    it("should remove a domain's keys when the domain is deleted", async () => {
      const { cookie, workspaceId } = await testApp.createOwner()
      const domain = await testApp.createDomain(workspaceId)
      const key = await testApp.createKey({ cookie, workspaceId }, { domainId: domain.id })

      await testApp.db.domain.delete({ where: { id: domain.id } })
      const { status } = await testApp.rest("GET", `/workspaces/${workspaceId}/links`, { key })

      expect(status).toBe(401)
    })
  })
})
