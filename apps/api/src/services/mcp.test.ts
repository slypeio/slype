import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import {
  expectAnnotationsStated,
  expectDescriptionsWithin,
  expectExposureComplete,
  measureToolsList,
} from "@underpin/mcp/testing"
import { getOpenApiDocument } from "../orpc/openapi"
import { createTestApp } from "../test-app"
import { exposure } from "./mcp"

const version = "2026-07-28"
const range = { from: "2026-03-07", to: "2026-03-09" }

it("should account for every public operation", async () => {
  expectExposureComplete(await getOpenApiDocument(), exposure)
})

describe.skipIf(skipWithoutPostgres)("Slype MCP", () => {
  let app: Awaited<ReturnType<typeof createTestApp>>
  beforeAll(async () => {
    app = await createTestApp()
  }, 60_000)
  afterAll(async () => {
    await app?.drop()
  })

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
          { workspaceId, access: "read" },
          { workspaceId: second.id, access: "read" },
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
      expect(await app.tool(key, name, args)).toEqual(body)
      return body
    }

    const base = `/workspaces/${workspaceId}`
    const list = { action: "list" }
    await compare("workspaces_read", list, "/workspaces")
    await compare(
      "domains_read",
      { ...list, workspaceId: secondId },
      `/workspaces/${secondId}/domains`,
    )
    await compare("tags_read", { ...list, workspaceId }, `${base}/tags`)
    const filters = {
      search: "launch",
      domainId,
      sort: "clicks",
      order: "desc",
      page: "1",
      perPage: "5",
    }
    await compare(
      "links_read",
      { ...list, workspaceId, ...filters },
      `${base}/links?${new URLSearchParams(filters)}`,
    )
    const dates = new URLSearchParams(range)
    for (const [action, procedure, ids, path] of [
      ["get_workspace", "getWorkspace", {}, ""],
      ["get_domain", "getDomain", { domainId }, `/domains/${domainId}`],
      ["get_link", "getLink", { linkId }, `/links/${linkId}`],
    ] as const) {
      const args = { workspaceId, ...ids, ...range }
      const stats = await compare(
        "stats_read",
        { action, ...args },
        `${base}${path}/stats?${dates}`,
      )
      const dashboard = await app.call(`stats/${procedure}`, args, cookie)
      expect(stats).toEqual(dashboard.body)
      expect(stats).toMatchObject({
        clicks: 2,
        lifetimeClicks: 9,
        importedClicks: 7,
        timeline: [{ clicks: 0 }, { clicks: 1 }, { clicks: 1 }],
      })
    }
    const second = await compare(
      "stats_read",
      { action: "get_domain", workspaceId: secondId, domainId, ...range },
      `/workspaces/${secondId}/domains/${domainId}/stats?${dates}`,
    )
    expect(second.clicks).toBe(1)
  })

  it("should require an explicit authorized workspace and preserve public errors", async () => {
    const { key, workspaceId } = await pair()
    const missing = "BAD_REQUEST: Missing `workspaceId`."
    expect(await app.tool(key, "links_read", { action: "list" })).toStartWith(missing)
    expect(
      await app.tool(key, "stats_read", { action: "get_link", linkId: crypto.randomUUID() }),
    ).toStartWith(missing)
    const outside = await app.createOwner()
    expect(
      await app.tool(key, "domains_read", { action: "list", workspaceId: outside.workspaceId }),
    ).toBe("FORBIDDEN: You do not have access to this workspace.")
    expect(
      await app.tool(key, "stats_read", {
        action: "get_workspace",
        workspaceId,
        from: range.to,
        to: range.from,
      }),
    ).toBe("BAD_REQUEST: Pick a range of 1 to 366 days.\n`get_workspace` requires `workspaceId`.")
  })

  it("should default only omitted IDs and list shared domains before the first link", async () => {
    const owner = await app.createOwner()
    const key = await app.createKey(owner)
    const domain = await app.db.domain.create({
      data: { hostname: "available.example.com", shared: true, verificationStatus: "verified" },
    })
    expect(await app.tool(key, "links_read", { action: "list" })).toMatchObject({
      items: [],
      total: 0,
    })
    expect(await app.tool(key, "domains_read", { action: "list" })).toContainEqual({
      id: domain.id,
      hostname: domain.hostname,
      shared: true,
      verificationStatus: "verified",
    })
    expect(await app.tool(key, "stats_read", { action: "get_workspace" })).toMatchObject({
      clicks: 0,
    })
    expect(
      await app.tool(key, "links_read", { action: "list", workspaceId: crypto.randomUUID() }),
    ).toContain("FORBIDDEN")
    expect(await app.tool(key, "links_write", { action: "create" })).toContain("links_write")
  })

  it("should refuse dashboard sessions, invalid tokens and revoked keys", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const { body } = await app.call<{ key: string; id: string }>(
      "apiKeys/create",
      { name: "Temporary", grants: [{ workspaceId, access: "read" }] },
      cookie,
    )
    expect(await app.tool(body.key, "tags_read", { action: "list" })).toEqual([])
    expect((await app.call("apiKeys/deleteOwn", { apiKeyId: body.id }, cookie)).status).toBe(200)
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
    for (const [token, maxLegacy, maxCurrent] of [
      [key, 3598, 3737],
      [single, 3552, 3691],
    ] as const) {
      for (const { count, tools, bytes, version: protocol } of await measureToolsList(
        app.mcpRequest,
        token,
      )) {
        expect(count).toBe(5)
        expect(tools.map(entry => entry.name).sort()).toEqual([
          "domains_read",
          "links_read",
          "stats_read",
          "tags_read",
          "workspaces_read",
        ])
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
          expect(schema.required).toEqual(["action"])
          expect(Reflect.get(entry, "description")).toEqual(
            token === key && entry.name !== "workspaces_read"
              ? expect.stringContaining("`workspaceId`")
              : expect.not.stringContaining("workspaceId"),
          )
        }
      }
    }
  })
})
