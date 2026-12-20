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

  it("should match every read action across two workspaces and a local clock change", async () => {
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
  })

  it("should set up a domain and move a tagged link to a new destination behind the same short URL", async () => {
    const owner = await app.createOwner()
    const key = await app.createKey(owner)
    const hostname = "launch.acme.com"
    const domain = await app.tool(key, "domains_write", { action: "create", hostname })
    expect(domain).toMatchObject({ hostname, verificationStatus: "pending" })
    const setup = await app.tool(key, "domains_read", { action: "get_setup", domainId: domain.id })
    expect(setup.record).toEqual(domain.record)
    const verify = { action: "verify", domainId: domain.id }
    expect(await app.tool(key, "domains_write", verify)).toMatchObject({ check: "missing" })
    app.dns.records.set(setup.record.name, [setup.record.value])
    expect(await app.tool(key, "domains_write", verify)).toMatchObject({
      check: "found",
      verificationStatus: "verified",
    })

    const tag = { action: "create", name: "Launch" }
    const { id: tagId } = await app.tool(key, "tags_write", tag)
    expect(await app.tool(key, "tags_write", tag)).toBe("CONFLICT: That tag already exists.")
    const create = {
      action: "create",
      domainId: domain.id,
      slug: "pricing",
      destination: "https://acme.com/pricing",
      tagIds: [tagId],
    }
    const link = await app.tool(key, "links_write", create)
    expect(link).toMatchObject({ hostname, slug: "pricing", tags: [{ id: tagId }] })
    expect(await app.tool(key, "links_write", create)).toBe(
      "CONFLICT: That slug is taken on this domain.",
    )
    const before = await app.handleRedirect(new Request(`http://${hostname}/pricing`))
    expect(before.headers.get("location")).toBe("https://acme.com/pricing")
    expect(
      await app.tool(key, "links_write", {
        action: "update",
        linkId: link.id,
        destination: "https://acme.com/plans",
      }),
    ).toMatchObject({
      slug: "pricing",
      tags: [{ id: tagId }],
      destination: "https://acme.com/plans",
    })

    const response = await app.handleRedirect(new Request(`http://${hostname}/pricing`))
    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("https://acme.com/plans")
    expect(await app.db.link.count({ where: { workspaceId: owner.workspaceId } })).toBe(1)
    expect(await app.db.tag.count({ where: { workspaceId: owner.workspaceId } })).toBe(1)
  })

  it("should leave each write rule to its route", async () => {
    const owner = await app.createOwner()
    const key = await app.createKey(owner)
    const domain = await app.createDomain(owner.workspaceId)
    const { id: tagId } = await app.tool(key, "tags_write", { action: "create", name: "Launch" })
    expect(
      await app.tool(key, "tags_write", { action: "update", tagId, color: "gray" }),
    ).toMatchObject({ name: "Launch", color: "gray" })
    expect(
      await app.tool(key, "tags_write", {
        action: "update",
        tagId: crypto.randomUUID(),
        name: "New",
      }),
    ).toBe("NOT_FOUND: That tag does not exist.")
    expect(await app.db.tag.count({ where: { workspaceId: owner.workspaceId } })).toBe(1)

    const { id: linkId } = await app.tool(key, "links_write", {
      action: "create",
      domainId: domain.id,
      slug: "blocked",
      destination: "https://acme.com",
    })
    await app.db.link.update({ where: { id: linkId }, data: { status: "blocked" } })
    expect(
      await app.tool(key, "links_write", {
        action: "update",
        linkId,
        destination: "https://acme.com/new",
      }),
    ).toBe("FORBIDDEN: This link is blocked and cannot change.")

    const { cookie } = await app.signUp("demoted-admin@acme.com")
    const { id: userId } = await app.db.user.findUniqueOrThrow({
      where: { email: "demoted-admin@acme.com" },
    })
    const { id } = await app.db.membership.create({
      data: { userId, workspaceId: owner.workspaceId, role: "admin" },
    })
    const member = await app.createKey({ cookie, workspaceId: owner.workspaceId })
    await app.db.membership.update({ where: { id }, data: { role: "member" } })
    const reader = await app.createKey(owner, "read")
    for (const token of [member, reader]) {
      expect(
        await app.tool(token, "domains_read", { action: "get_setup", domainId: domain.id }),
      ).toMatchObject({ hostname: domain.hostname })
    }
    expect(await app.tool(member, "domains_write", { action: "verify", domainId: domain.id })).toBe(
      "FORBIDDEN: This action needs the admin role.",
    )
    expect(await app.tool(reader, "tags_write", { action: "create", name: "Read" })).toBe(
      "Tool tags_write not found",
    )
  })

  it("should keep one row from concurrent creates and create a deleted row again", async () => {
    const owner = await app.createOwner()
    const key = await app.createKey(owner)
    const domain = await app.createDomain(owner.workspaceId)
    const where = { workspaceId: owner.workspaceId }
    const tag = { action: "create", name: "Retry" }
    const link = {
      action: "create",
      domainId: domain.id,
      slug: "retry",
      destination: "https://acme.com",
    }

    const results = await Promise.all([
      app.tool(key, "tags_write", tag),
      app.tool(key, "tags_write", tag),
      app.tool(key, "links_write", link),
      app.tool(key, "links_write", link),
    ])
    expect(results.filter(result => typeof result === "string").sort()).toEqual([
      "CONFLICT: That slug is taken on this domain.",
      "CONFLICT: That tag already exists.",
    ])
    const [oldTag, oldLink] = results.filter(result => typeof result !== "string")
    expect([oldTag, oldLink]).toMatchObject([{ name: "Retry" }, { slug: "retry" }])
    expect(await app.db.tag.count({ where })).toBe(1)
    expect(await app.db.link.count({ where })).toBe(1)

    const base = `/workspaces/${owner.workspaceId}`
    expect((await app.rest("DELETE", `${base}/tags/${oldTag.id}`, { key })).status).toBe(204)
    expect((await app.rest("DELETE", `${base}/links/${oldLink.id}`, { key })).status).toBe(204)
    const newTag = await app.tool(key, "tags_write", tag)
    const newLink = await app.tool(key, "links_write", link)
    expect(newTag).toMatchObject({ name: "Retry" })
    expect(newLink).toMatchObject({ slug: "retry" })
    expect(newTag.id).not.toBe(oldTag.id)
    expect(newLink.id).not.toBe(oldLink.id)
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

  it("should list five read tools for Read and eight tools for Write on both protocol versions", async () => {
    const { key } = await pair()
    const owner = await app.createOwner()
    const single = await app.createKey(owner)
    const reads = ["domains_read", "links_read", "stats_read", "tags_read", "workspaces_read"]
    const writes = ["domains_write", "links_write", "tags_write"]
    for (const [token, names, maxLegacy, maxCurrent] of [
      [key, reads, 3770, 3909],
      [single, [...reads, ...writes], 7189, 7328],
    ] as const) {
      for (const { tools, bytes, version: protocol } of await measureToolsList(
        app.mcpRequest,
        token,
      )) {
        expect(tools.map(entry => entry.name).sort()).toEqual([...names].sort())
        expect(bytes).toBeLessThanOrEqual(protocol === version ? maxCurrent : maxLegacy)
        expectDescriptionsWithin(tools)
        expectAnnotationsStated(tools)
        for (const entry of tools) {
          const readOnly = entry.name.endsWith("_read")
          expect(entry.annotations).toEqual({
            readOnlyHint: readOnly,
            destructiveHint: !readOnly,
            idempotentHint: readOnly,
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
