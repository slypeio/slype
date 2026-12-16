import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createFakeDomainSetup } from "../../services/domains/test-domain-setup"
import { createTestApp } from "../../test-app"

interface Key {
  id: string
  version: string
}

describe.skipIf(skipWithoutPostgres)("personal keys and the public API", () => {
  let app: Awaited<ReturnType<typeof createTestApp>>
  const { setup, states } = createFakeDomainSetup()

  beforeAll(async () => {
    app = await createTestApp({ domainSetup: setup })
  }, 60_000)
  afterAll(async () => {
    await app?.drop()
  })

  it("should publish each operation with a stable name and documented inputs", async () => {
    interface Schema {
      description?: string
    }
    interface Operation {
      operationId: string
      summary: string
      responses: Record<string, unknown>
      parameters?: { schema: Schema }[]
      requestBody?: {
        content: { "application/json": { schema: { properties: Record<string, Schema> } } }
      }
    }
    const { status, body } = await app.rest<{ paths: Record<string, Record<string, Operation>> }>(
      "GET",
      "/openapi.json",
    )
    expect(status).toBe(200)
    expect(body).toMatchObject({
      openapi: expect.stringMatching(/^3\.1\./),
      servers: [{ url: "/api/v1" }],
      security: [{ apiKey: [] }],
    })
    const operations = Object.values(body.paths).flatMap(path => Object.values(path))
    expect(operations.map(operation => operation.operationId).sort()).toEqual(
      [
        "listWorkspaces",
        "listLinks",
        "getLink",
        "createLink",
        "updateLink",
        "deleteLink",
        "listTags",
        "createTag",
        "updateTag",
        "deleteTag",
        "listDomains",
        "getDomainSetup",
        "createDomain",
        "verifyDomain",
        "updateDomain",
        "deleteDomain",
        "getWorkspaceStats",
        "getDomainStats",
        "getLinkStats",
      ].sort(),
    )
    expect(body.paths["/workspaces/{workspaceId}/domains/{domainId}"]?.delete).toMatchObject({
      operationId: "deleteDomain",
      parameters: [
        { name: "workspaceId", in: "path", required: true },
        { name: "domainId", in: "path", required: true },
      ],
      requestBody: {
        content: { "application/json": { schema: { required: ["confirmHostname"] } } },
      },
    })
    for (const resource of ["links", "tags"]) {
      expect(body.paths[`/workspaces/{workspaceId}/${resource}`]?.post?.parameters).toContainEqual(
        expect.objectContaining({ name: "Idempotency-Key", in: "header", required: false }),
      )
    }
    for (const resource of ["domains/{domainId}", "links/{linkId}", "tags/{tagId}"]) {
      const remove = body.paths[`/workspaces/{workspaceId}/${resource}`]?.delete
      expect(remove?.responses["204"]).toEqual({ description: "No content." })
    }
    for (const { summary, parameters, requestBody } of operations) {
      expect(summary).toBeTruthy()
      for (const { schema } of parameters ?? []) {
        expect(schema.description).toBeTruthy()
      }
      const fields = requestBody?.content["application/json"].schema.properties
      for (const field of Object.values(fields ?? {})) {
        expect(field.description).toBeTruthy()
      }
    }
  })

  async function createPair() {
    const first = await app.createOwner()
    const second = await app.createOwner()
    const { userId } = await app.db.membership.findFirstOrThrow({
      where: { workspaceId: first.workspaceId },
    })
    const membership = await app.db.membership.create({
      data: { workspaceId: second.workspaceId, userId, role: "admin" },
    })
    const domain = await app.createDomain(second.workspaceId)
    const read = { workspaceId: first.workspaceId, scopes: ["links:read"], domainId: null }
    const write = {
      workspaceId: second.workspaceId,
      scopes: ["links:write", "domains:read", "domains:write", "stats:read"],
      domainId: domain.id,
    }
    const input = { name: "Sync", grants: [read, write] }

    async function issue() {
      const result = await app.call<{ id: string; key: string }>(
        "apiKeys/create",
        input,
        first.cookie,
      )
      expect(result.status).toBe(200)
      const { id: apiKeyId, key } = result.body
      const { body } = await app.call<Key[]>("apiKeys/personal", undefined, first.cookie)
      const [personal] = body
      expect(personal?.id).toBe(apiKeyId)
      expect(personal).not.toContainKey("key")
      expect(personal).not.toContainKey("hashedKey")

      return { apiKeyId, key, edit: { ...input, apiKeyId, version: personal?.version } }
    }
    return { first, second, read, write, domain, membership, input, issue }
  }

  it("should discover only selected workspaces and keep changes local to each admin", async () => {
    const { first, second, read, write, domain, issue } = await createPair()
    const events = app.tracked.getEvents("api_key_created").length
    const { apiKeyId, key, edit } = await issue()
    expect(app.tracked.getEvents("api_key_created").slice(events)).toMatchObject([
      { properties: { workspaceCount: 2, domainLimitedCount: 1 } },
    ])
    const { body: third } = await app.call(
      "workspaces/create",
      { name: "Third", slug: "third" },
      first.cookie,
    )
    const switched = await app.call("workspaces/switch", { workspaceId: third.id }, first.cookie)
    expect(switched.status).toBe(200)
    expect((await app.rest("GET", "/workspaces", { cookie: first.cookie })).status).toBe(401)
    const discovery = await app.rest<unknown[]>("GET", "/workspaces", { key, cookie: first.cookie })
    expect(discovery.body).toEqual([
      { id: read.workspaceId, name: "Acme", scopes: read.scopes, domainId: null },
      { id: write.workspaceId, name: "Acme", scopes: write.scopes, domainId: domain.id },
    ])
    const firstPath = `/workspaces/${read.workspaceId}`
    const secondPath = `/workspaces/${write.workspaceId}`
    expect((await app.rest("GET", `${firstPath}/links`, { key })).status).toBe(200)
    expect((await app.rest("GET", `${secondPath}/links`, { key })).status).toBe(403)
    expect(
      (
        await app.rest("POST", `${secondPath}/links`, {
          key,
          body: { domainId: domain.id, destination: "https://example.com" },
        })
      ).status,
    ).toBe(201)

    const local = { workspaceId: write.workspaceId, apiKeyId }
    const audit = await app.call("apiKeys/list", local, second.cookie)
    expect(audit.body).toMatchObject([
      {
        id: apiKeyId,
        scopes: write.scopes,
        domainId: domain.id,
        createdBy: { name: expect.any(String) },
      },
    ])
    expect(JSON.stringify(audit.body)).not.toContain(read.workspaceId)
    expect((await app.call<Key[]>("apiKeys/personal", undefined, second.cookie)).body).toEqual([])
    expect((await app.call("apiKeys/update", edit, second.cookie)).status).toBe(404)
    expect((await app.call("apiKeys/revokePersonal", { apiKeyId }, second.cookie)).status).toBe(404)
    expect((await app.call("apiKeys/revoke", local, second.cookie)).status).toBe(200)
    expect((await app.call("apiKeys/update", edit, first.cookie)).status).toBe(409)
    expect((await app.rest<unknown[]>("GET", "/workspaces", { key })).body).toEqual([
      { id: read.workspaceId, name: "Acme", scopes: read.scopes, domainId: null },
    ])
    expect((await app.rest("GET", `${secondPath}/domains`, { key })).status).toBe(403)
    expect((await app.rest("GET", `${firstPath}/links`, { key })).status).toBe(200)
    expect((await app.call("apiKeys/revokePersonal", { apiKeyId }, first.cookie)).status).toBe(200)
    expect((await app.rest("GET", "/workspaces", { key })).status).toBe(401)
  })

  it("should reject a second edit based on the same permissions", async () => {
    const { first, issue } = await createPair()
    const { edit } = await issue()
    const saves = await Promise.all(
      ["News", "Docs"].map(name => app.call("apiKeys/update", { ...edit, name }, first.cookie)),
    )
    expect(saves.map(save => save.status).sort((a, b) => a - b)).toEqual([200, 409])
  })

  it("should replace every selected workspace without deleting the key", async () => {
    const { first, issue } = await createPair()
    const { key, edit } = await issue()
    const { body: third } = await app.call(
      "workspaces/create",
      { name: "Other", slug: "other" },
      first.cookie,
    )
    const grant = { workspaceId: third.id, domainId: null, scopes: ["tags:write"] }
    const result = await app.call(
      "apiKeys/update",
      { ...edit, name: "New", grants: [grant] },
      first.cookie,
    )
    expect(result.status).toBe(200)
    expect((await app.rest<unknown[]>("GET", "/workspaces", { key })).body).toEqual([
      { id: third.id, name: "Other", domainId: null, scopes: grant.scopes },
    ])
    expect((await app.call<Key[]>("apiKeys/personal", undefined, first.cookie)).body).toMatchObject(
      [{ name: "New", grants: [grant] }],
    )
  })

  it("should reject the whole selection after demotion but allow the owner to reduce access", async () => {
    const { first, read, write, issue, membership, input } = await createPair()
    const { edit, key } = await issue()
    await app.db.membership.update({ where: { id: membership.id }, data: { role: "member" } })
    expect((await app.call("apiKeys/create", input, first.cookie)).status).toBe(403)
    expect(
      (await app.call("apiKeys/create", { ...input, grants: [read, read] }, first.cookie)).status,
    ).toBe(400)
    expect((await app.call<Key[]>("apiKeys/personal", undefined, first.cookie)).body).toHaveLength(
      1,
    )
    const wider = { ...read, scopes: ["tags:read"] }
    for (const grant of [
      { ...write, domainId: null },
      { ...write, scopes: ["links:read"] },
    ]) {
      const update = await app.call(
        "apiKeys/update",
        { ...edit, grants: [wider, grant] },
        first.cookie,
      )
      expect(update.status).toBe(403)
    }
    expect((await app.rest<unknown[]>("GET", "/workspaces", { key })).body).toMatchObject([
      { scopes: read.scopes },
      { scopes: ["links:write", "domains:read", "stats:read"] },
    ])
    expect(
      (await app.rest("GET", `/workspaces/${write.workspaceId}/domains/${write.domainId}`, { key }))
        .status,
    ).toBe(403)
    const reduced = await app.call(
      "apiKeys/update",
      { ...edit, grants: [{ ...write, scopes: ["links:write"] }] },
      first.cookie,
    )
    expect(reduced.status).toBe(200)
    expect((await app.rest<unknown[]>("GET", "/workspaces", { key })).body).toMatchObject([
      { id: write.workspaceId, scopes: ["links:write"] },
    ])
  })

  async function createVerifiedSharedDomain() {
    const shared = await app.createDomain(null, true)
    return app.db.domain.update({
      where: { id: shared.id },
      data: { verificationStatus: "verified" },
    })
  }

  it("should apply the domain limit to discovery, setup and every level of reporting", async () => {
    const { read, write, domain, issue } = await createPair()
    const { key } = await issue()
    const first = `/workspaces/${read.workspaceId}`
    const base = `/workspaces/${write.workspaceId}`
    const other = await app.createDomain(write.workspaceId)
    const shared = await createVerifiedSharedDomain()
    async function addTraffic(domainId: string, importedClicks: number) {
      const link = await app.db.link.create({
        data: {
          workspaceId: write.workspaceId,
          domainId,
          slug: "example",
          destination: "https://example.com",
          importedClicks,
        },
      })
      await app.db.click.create({
        data: { domainId, linkId: link.id, clickedAt: new Date("2026-03-01T10:00:00Z") },
      })
      return link.id
    }
    const linkId = await addTraffic(domain.id, 4)
    const hidden = await addTraffic(other.id, 100)
    await addTraffic(shared.id, 200)
    expect((await app.rest<unknown[]>("GET", `${base}/domains`, { key })).body).toEqual([
      { id: domain.id, hostname: domain.hostname, shared: false, verificationStatus: "pending" },
    ])
    expect(
      (
        await app.rest("POST", `${base}/domains`, {
          key,
          body: { hostname: "another.example.com" },
        })
      ).status,
    ).toBe(403)
    expect((await app.rest("GET", `${base}/domains/${other.id}`, { key })).status).toBe(403)
    expect((await app.rest("GET", `${first}/stats`, { key })).status).toBe(403)
    expect((await app.rest("GET", `${first}/domains/${domain.id}`, { key })).status).toBe(403)
    expect(
      (
        await app.rest("DELETE", `${first}/domains/${domain.id}`, {
          key,
          body: { confirmHostname: domain.hostname },
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await app.rest("DELETE", `${base}/domains/${other.id}`, {
          key,
          body: { confirmHostname: other.hostname },
        })
      ).status,
    ).toBe(403)
    for (const path of ["", `/domains/${domain.id}`, `/links/${linkId}`]) {
      const report = await app.rest("GET", `${base + path}/stats?from=2026-03-01&to=2026-03-01`, {
        key,
      })
      expect(report.body).toMatchObject({
        clicks: 1,
        importedClicks: 4,
        lifetimeClicks: 5,
        links: [{ id: linkId }],
      })
    }
    for (const path of [`/domains/${other.id}`, `/links/${hidden}`]) {
      expect((await app.rest("GET", `${base + path}/stats`, { key })).status).toBe(403)
    }
  })

  it("should keep domain setup out of the list and require confirmation to delete", async () => {
    const owner = await app.createOwner()
    const key = await app.createKey(owner, { scopes: ["domains:write"] })
    const reader = await app.createKey(owner, { scopes: ["domains:read"] })
    const base = `/workspaces/${owner.workspaceId}/domains`
    const hostname = "api.example.com"
    const created = await app.rest<{ id: string }>("POST", base, { key, body: { hostname } })
    expect(created.status).toBe(201)
    const path = `${base}/${created.body.id}`
    const shared = await createVerifiedSharedDomain()
    const list = await app.rest("GET", base, { key: reader })
    expect(list.body).toContainEqual({
      id: created.body.id,
      hostname,
      shared: false,
      verificationStatus: "pending",
    })
    expect(list.body).toContainEqual({
      id: shared.id,
      hostname: shared.hostname,
      shared: true,
      verificationStatus: "verified",
    })
    expect(JSON.stringify(list.body)).not.toContain('"record"')
    expect((await app.rest("GET", path, { key: reader })).status).toBe(403)
    const details = await app.rest<{ record: { name: string; value: string } }>("GET", path, {
      key,
    })
    expect(details.body).toMatchObject({
      record: { type: "TXT" },
      routing: { record: { type: "CNAME", name: hostname } },
    })
    const { record } = details.body
    app.dns.records.set(record.name, [record.value])
    expect((await app.rest("POST", `${path}/verify`, { key })).body).toMatchObject({
      verificationStatus: "verified",
    })
    expect(states.has(hostname)).toBe(true)
    const urls = { rootUrl: "https://example.com/home", notFoundUrl: "https://example.com/missing" }
    expect((await app.rest("PATCH", path, { key, body: urls })).body).toMatchObject(urls)
    expect((await app.rest("DELETE", path, { key })).status).toBe(400)
    expect(
      (await app.rest("DELETE", path, { key, body: { confirmHostname: "wrong.example.com" } }))
        .status,
    ).toBe(400)
    expect(
      (await app.rest("DELETE", path, { key, body: { confirmHostname: hostname } })).status,
    ).toBe(204)
    expect((await app.rest("GET", path, { key })).status).toBe(404)
  })
})
