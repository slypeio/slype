import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { hashApiKey } from "../../lib/api-keys"
import { createTestApp } from "../../test-app"
import { addWorkspaceGrant } from "../grants"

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
      expect(body.key).toStartWith("slype_")
      expect(body).not.toContainKey("hashedKey")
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

  describe("workspace grants", () => {
    async function createPair() {
      const first = await testApp.createOwner()
      const second = await testApp.createOwner()
      const { userId } = await testApp.db.membership.findFirstOrThrow({
        where: { workspaceId: first.workspaceId },
      })
      const key = await testApp.createKey(first, { scopes: ["links:read"] })
      const { id: credentialId } = await testApp.db.apiKey.findUniqueOrThrow({
        where: { hashedKey: hashApiKey(key) },
      })
      const workspaceId = second.workspaceId
      await testApp.db.membership.create({ data: { userId, workspaceId, role: "admin" } })
      const domain = await testApp.createDomain(workspaceId)

      function grant(actorId = userId) {
        return testApp.db.$transaction(transaction =>
          addWorkspaceGrant(transaction, {
            credentialId,
            userId: actorId,
            workspaceId,
            domainId: domain.id,
            scopes: ["tags:read"],
          }),
        )
      }

      return { first, second, userId, key, credentialId, domain, grant }
    }

    it("should use only the selected grant for access, lists and member counts", async () => {
      const { first, second, userId, key, domain, grant } = await createPair()
      const firstPath = `/workspaces/${first.workspaceId}`
      const workspaceId = second.workspaceId
      const secondPath = `/workspaces/${workspaceId}`
      expect((await testApp.rest("GET", `${secondPath}/tags`, { key })).status).toBe(403)
      await grant()
      expect((await testApp.rest("GET", `${firstPath}/links`, { key })).status).toBe(200)
      expect((await testApp.rest("GET", `${firstPath}/tags`, { key })).status).toBe(403)
      expect((await testApp.rest("GET", `${secondPath}/tags`, { key })).status).toBe(200)
      expect((await testApp.rest("GET", `${secondPath}/links`, { key })).status).toBe(403)
      const listed = await testApp.call("apiKeys/list", { workspaceId }, second.cookie)
      expect(listed.body).toMatchObject([{ scopes: ["tags:read"], domainId: domain.id }])
      const members = await testApp.call<{ userId: string; apiKeyCount: number }[]>(
        "members/list",
        { workspaceId },
        second.cookie,
      )
      expect(members.body.find(member => member.userId === userId)?.apiKeyCount).toBe(1)
    })

    it("should refuse another admin's credential and a second grant for the same workspace", async () => {
      const { second, grant } = await createPair()
      const { userId } = await testApp.db.membership.findFirstOrThrow({
        where: { workspaceId: second.workspaceId, role: "owner" },
      })

      expect(await grant(userId).catch((error: unknown) => error)).toMatchObject({ code: "P2025" })
      await grant()
      expect(await grant().catch((error: unknown) => error)).toMatchObject({ code: "P2002" })
    })

    it("should revoke one grant and delete the key with the last grant", async () => {
      const { first, second, key, credentialId, grant } = await createPair()
      await grant()
      async function revoke({ workspaceId, cookie }: typeof first) {
        const { status } = await testApp.call(
          "apiKeys/revoke",
          { workspaceId, apiKeyId: credentialId },
          cookie,
        )
        expect(status).toBe(200)
      }

      await revoke(second)
      expect(
        (await testApp.rest("GET", `/workspaces/${second.workspaceId}/tags`, { key })).status,
      ).toBe(403)
      expect(
        (await testApp.rest("GET", `/workspaces/${first.workspaceId}/links`, { key })).status,
      ).toBe(200)

      await revoke(first)
      expect(await testApp.db.credential.findUnique({ where: { id: credentialId } })).toBeNull()
      expect(
        (await testApp.rest("GET", `/workspaces/${first.workspaceId}/links`, { key })).status,
      ).toBe(401)
    })

    it("should delete the credential when two workspaces revoke it together", async () => {
      const { first, second, credentialId, grant } = await createPair()
      await grant()
      const results = await Promise.all(
        [first, second].map(({ workspaceId, cookie }) =>
          testApp.call("apiKeys/revoke", { workspaceId, apiKeyId: credentialId }, cookie),
        ),
      )

      expect(results.map(result => result.status)).toEqual([200, 200])
      expect(await testApp.db.credential.findUnique({ where: { id: credentialId } })).toBeNull()
    })

    it("should keep other grants when a restricted domain is deleted", async () => {
      const { first, second, key, domain, grant } = await createPair()
      await grant()
      await testApp.db.domain.delete({ where: { id: domain.id } })
      expect(
        (await testApp.rest("GET", `/workspaces/${second.workspaceId}/tags`, { key })).status,
      ).toBe(403)
      expect(
        (await testApp.rest("GET", `/workspaces/${first.workspaceId}/links`, { key })).status,
      ).toBe(200)
    })

    it("should keep other grants when a workspace is deleted", async () => {
      const { first, second, key, grant } = await createPair()
      await grant()
      await testApp.db.workspace.delete({ where: { id: first.workspaceId } })
      expect(
        (await testApp.rest("GET", `/workspaces/${second.workspaceId}/tags`, { key })).status,
      ).toBe(200)
    })

    it("should not restore a grant when a member rejoins", async () => {
      const { first, second, userId, key, grant } = await createPair()
      await grant()
      const workspaceId = second.workspaceId
      await testApp.call("members/remove", { workspaceId, userId }, second.cookie)
      await testApp.db.membership.create({ data: { userId, workspaceId, role: "member" } })
      expect((await testApp.rest("GET", `/workspaces/${workspaceId}/tags`, { key })).status).toBe(
        403,
      )
      expect(
        (await testApp.rest("GET", `/workspaces/${first.workspaceId}/links`, { key })).status,
      ).toBe(200)
      expect(await grant().catch((error: unknown) => error)).toMatchObject({ code: "FORBIDDEN" })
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
      expect(await testApp.db.workspaceGrant.count({ where: { workspaceId } })).toBe(0)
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
