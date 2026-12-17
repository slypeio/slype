import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import {
  callMcp,
  expectAnnotationsStated,
  expectDescriptionsWithin,
  expectExposureComplete,
  formatOpenApiSnapshot,
  measureToolsList,
} from "@underpin/mcp/testing"
import { getOpenApiDocument } from "../orpc/openapi"
import { createTestApp } from "../test-app"
import { getExposure } from "./mcp"

const version = "2026-07-28"
const range = { from: "2026-03-07", to: "2026-03-09" }

it("should match the published OpenAPI snapshot", async () => {
  const snapshot = Bun.file(new URL("../../openapi.json", import.meta.url))
  expect(formatOpenApiSnapshot(await getOpenApiDocument(), "/api/v1")).toBe(await snapshot.text())
})

it("should account for every public operation", async () => {
  expectExposureComplete(await getOpenApiDocument(), getExposure([]))
})

describe.skipIf(skipWithoutPostgres)("Slype MCP", () => {
  let app: Awaited<ReturnType<typeof createTestApp>>
  beforeAll(async () => {
    app = await createTestApp()
  }, 60_000)
  afterAll(async () => {
    await app?.drop()
  })

  async function endpoint(request: Request, key: string) {
    request.headers.set("authorization", `Bearer ${key}`)
    return app.app.request(request)
  }

  async function tool(key: string, name: string, args: Record<string, unknown> = {}) {
    const text = await callMcp(endpoint, key, {
      version,
      method: "tools/call",
      params: { name, arguments: args },
    })
    const { result, error } = JSON.parse(text)
    if (error) {
      return error.message
    }
    if (name === "getStats" && !result.isError) {
      expect(result.content[1].text).toContain("https://db-ip.com")
    }
    const content = result.content[0].text
    return result.isError ? content : JSON.parse(content)
  }

  async function pair() {
    const { cookie, workspaceId } = await app.createOwner()
    const { body: second } = await app.call<{ id: string }>(
      "workspaces/create",
      { name: "Second", slug: crypto.randomUUID() },
      cookie,
    )
    const {
      body: { key },
      status,
    } = await app.call<{ key: string }>(
      "apiKeys/create",
      {
        name: "Compare",
        grants: [
          { workspaceId, domainId: null, scopes: ["links:read", "tags:read", "stats:read"] },
          { workspaceId: second.id, domainId: null, scopes: ["domains:read", "stats:read"] },
        ],
      },
      cookie,
    )
    expect(status).toBe(200)
    return { key, cookie, workspaceId, secondId: second.id }
  }

  it("should match all five public reads across two workspaces and a local clock change", async () => {
    const { key, cookie, workspaceId, secondId } = await pair()
    await app.db.workspace.update({
      where: { id: workspaceId },
      data: { timezone: "America/New_York" },
    })
    const { id: domainId } = await app.db.domain.create({
      data: { hostname: "shared.example.com", shared: true, verificationStatus: "verified" },
    })
    async function addLink(id: string, slug: string) {
      return app.db.link.create({
        data: {
          workspaceId: id,
          slug,
          domainId,
          destination: "https://example.com",
          importedClicks: 7,
        },
      })
    }
    const { id: linkId } = await addLink(workspaceId, "launch")
    const other = await addLink(secondId, "other")
    await app.db.click.createMany({
      data: [
        { domainId, linkId, clickedAt: "2026-03-08T06:59:00Z", country: "PL" },
        { domainId, linkId, clickedAt: "2026-03-09T04:01:00Z", country: "PL" },
        { domainId, linkId, clickedAt: "2026-03-09T04:01:00Z", isBot: true },
        { domainId, linkId: other.id, clickedAt: "2026-03-09T04:01:00Z" },
      ],
    })

    async function compare(name: string, args: Record<string, unknown>, path: string) {
      const { status, body } = await app.rest("GET", path, { key })
      expect(status).toBe(200)
      expect(await tool(key, name, args)).toEqual(body)
      return body
    }

    const base = `/workspaces/${workspaceId}`
    await compare("listWorkspaces", {}, "/workspaces")
    await compare("listDomains", { workspaceId: secondId }, `/workspaces/${secondId}/domains`)
    await compare("listTags", { workspaceId }, `${base}/tags`)
    const filters = {
      search: "launch",
      domainId,
      sort: "clicks",
      order: "desc",
      page: "1",
      perPage: "5",
    }
    await compare(
      "listLinks",
      { workspaceId, ...filters },
      `${base}/links?${new URLSearchParams(filters)}`,
    )
    const dates = new URLSearchParams(range)
    for (const [report, ids, path] of [
      ["workspace", {}, ""],
      ["domain", { domainId }, `/domains/${domainId}`],
      ["link", { linkId }, `/links/${linkId}`],
    ] as const) {
      const args = { workspaceId, ...ids, ...range }
      const stats = await compare("getStats", { report, ...args }, `${base}${path}/stats?${dates}`)
      const dashboard = await app.call(`stats/${report}`, args, cookie)
      expect(stats).toEqual(dashboard.body)
      expect(stats).toMatchObject({
        clicks: 2,
        lifetimeClicks: 9,
        importedClicks: 7,
        timeline: [{ clicks: 0 }, { clicks: 1 }, { clicks: 1 }],
      })
    }
    const second = await compare(
      "getStats",
      { report: "domain", workspaceId: secondId, domainId, ...range },
      `/workspaces/${secondId}/domains/${domainId}/stats?${dates}`,
    )
    expect(second.clicks).toBe(1)
  })

  it("should require an explicit authorized workspace and preserve public errors", async () => {
    const { key, workspaceId, secondId } = await pair()
    const missing = "BAD_REQUEST: Missing workspaceId."
    expect(await tool(key, "listLinks")).toBe(missing)
    expect(await tool(key, "getStats", { report: "link", linkId: crypto.randomUUID() })).toBe(
      missing,
    )
    expect(await tool(key, "listLinks", { workspaceId: secondId })).toBe(
      "FORBIDDEN: This action needs the links:read scope.",
    )
    const outside = await app.createOwner()
    expect(await tool(key, "listDomains", { workspaceId: outside.workspaceId })).toBe(
      "FORBIDDEN: You do not have access to this workspace.",
    )
    expect(
      await tool(key, "getStats", {
        workspaceId,
        report: "workspace",
        from: range.to,
        to: range.from,
      }),
    ).toBe("BAD_REQUEST: Pick a range of 1 to 366 days.")
  })

  it("should default only omitted IDs and list shared domains before the first link", async () => {
    const owner = await app.createOwner()
    const key = await app.createKey(owner)
    const domain = await app.db.domain.create({
      data: { hostname: "available.example.com", shared: true, verificationStatus: "verified" },
    })
    expect(await tool(key, "listLinks")).toMatchObject({ items: [], total: 0 })
    expect(await tool(key, "listDomains")).toContainEqual({
      id: domain.id,
      hostname: domain.hostname,
      shared: true,
      verificationStatus: "verified",
    })
    expect(await tool(key, "getStats", { report: "workspace" })).toMatchObject({ clicks: 0 })
    expect(await tool(key, "listLinks", { workspaceId: crypto.randomUUID() })).toContain(
      "FORBIDDEN",
    )
    expect(await tool(key, "createLink")).toContain("createLink")
  })

  it("should limit discovery and reports to the granted domain", async () => {
    const owner = await app.createOwner()
    const domain = await app.createDomain(owner.workspaceId)
    const other = await app.createDomain(owner.workspaceId)
    const key = await app.createKey(owner, {
      domainId: domain.id,
      scopes: ["domains:read", "stats:read"],
    })
    expect(await tool(key, "listDomains")).toEqual([expect.objectContaining({ id: domain.id })])
    expect(await tool(key, "getStats", { report: "domain", domainId: other.id })).toContain(
      "FORBIDDEN",
    )
    expect(await tool(key, "getStats", { report: "workspace" })).toContain("BAD_REQUEST")
    expect(await tool(key, "listLinks")).toContain("listLinks")
  })

  it("should not label a restricted report as a workspace total on a mixed key", async () => {
    const { workspaceId, secondId, key } = await pair()
    const domain = await app.createDomain(secondId)
    await app.db.workspaceGrant.updateMany({
      where: { workspaceId: secondId },
      data: { domainId: domain.id },
    })
    expect(await tool(key, "getStats", { report: "workspace", workspaceId })).toMatchObject({
      clicks: 0,
    })
    expect(await tool(key, "getStats", { report: "workspace", workspaceId: secondId })).toContain(
      "FORBIDDEN",
    )
    expect(
      await tool(key, "getStats", { report: "domain", workspaceId: secondId, domainId: domain.id }),
    ).toMatchObject({ clicks: 0 })
  })

  it("should keep a legacy key in its original workspace", async () => {
    const owner = await app.createOwner()
    const key = await app.createKey(owner, { scopes: ["links:read"] })
    await app.db.credential.updateMany({
      where: { grants: { some: { workspaceId: owner.workspaceId } } },
      data: { ownerId: null, legacyWorkspaceId: owner.workspaceId },
    })
    expect(await tool(key, "listWorkspaces")).toEqual([
      { id: owner.workspaceId, name: "Acme", scopes: ["links:read"], domainId: null },
    ])
    expect(await tool(key, "listLinks")).toMatchObject({ total: 0 })
    expect(
      await tool(key, "listLinks", { workspaceId: (await app.createOwner()).workspaceId }),
    ).toContain("FORBIDDEN")
  })

  it("should refuse dashboard sessions, invalid tokens and revoked keys", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const { body } = await app.call<{ key: string; id: string }>(
      "apiKeys/create",
      {
        name: "Temporary",
        workspaceId,
        scopes: ["tags:read"],
      },
      cookie,
    )
    expect(await tool(body.key, "listTags")).toEqual([])
    expect((await app.call("apiKeys/revokePersonal", { apiKeyId: body.id }, cookie)).status).toBe(
      200,
    )
    for (const authorization of ["", "Bearer invalid", `Bearer ${body.key}`]) {
      const response = await app.app.request("/mcp", {
        method: "POST",
        headers: { authorization, cookie },
      })
      expect(response.status).toBe(401)
      expect(response.headers.get("www-authenticate")).toContain("Bearer")
    }
  })

  it("should keep discovery flat and read-only for both protocol versions", async () => {
    const { key } = await pair()
    const owner = await app.createOwner()
    const single = await app.createKey(owner)
    const limited = await app.createKey(owner, { scopes: ["tags:read"] })
    for (const [token, maxLegacy, maxCurrent] of [
      [key, 3271, 3410],
      [single, 3176, 3315],
      [limited, 747, 886],
    ] as const) {
      for (const { count, tools, bytes, version: protocol } of await measureToolsList(
        endpoint,
        token,
      )) {
        expect(count).toBe(token === limited ? 2 : 5)
        expect(bytes).toBeLessThanOrEqual(protocol === version ? maxCurrent : maxLegacy)
        expectDescriptionsWithin(tools)
        expectAnnotationsStated(tools)
        for (const entry of tools) {
          expect(entry.annotations).toEqual({
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          })
          expect(entry).not.toHaveProperty("outputSchema")
          const schema = Reflect.get(entry, "inputSchema")
          expect(schema.type).toBe("object")
          for (const union of ["oneOf", "allOf", "anyOf"]) {
            expect(schema).not.toHaveProperty(union)
          }
          expect(schema.required?.includes("workspaceId") ?? false).toBe(
            token === key && entry.name !== "listWorkspaces",
          )
        }
      }
    }
  })
})
