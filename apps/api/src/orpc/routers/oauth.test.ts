import { afterAll, beforeAll, describe, expect, it, setSystemTime } from "bun:test"
import type { WorkspaceGrant } from "@slype/core/api-keys"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { startConnection } from "@underpin/mcp/testing/oauth"
import { DAY_MS } from "@underpin/utils"
import { decodeJwt } from "jose"
import { z } from "zod"
import { createJobs } from "../../jobs/registry"
import { createAuth } from "../../lib/auth"
import { createTestApp, TEST_AUTH_SECRET } from "../../test-app"

const origin = "http://localhost:6773"
const issuer = `${origin}/api/auth`
const metadata = "/.well-known/oauth-protected-resource/mcp"
const resource = `${origin}/mcp`

function read(workspaceId: string): WorkspaceGrant {
  return { workspaceId, scopes: ["stats:read", "links:read"], domainId: null }
}

describe.skipIf(skipWithoutPostgres)("Connected apps", () => {
  let app: Awaited<ReturnType<typeof createTestApp>>
  beforeAll(async () => {
    app = await createTestApp()
  }, 60_000)
  afterAll(() => app?.drop())

  async function send(url: string, init?: RequestInit) {
    expect(new URL(url).origin).toBe(origin)
    return app.app.request(url, init)
  }

  async function connect(
    cookie = "",
    options: {
      omitResource?: boolean
      prompt?: string
      maxAge?: number
      registration?: Parameters<typeof startConnection>[2]
    } = {},
  ) {
    const { target, finish, registration } = await startConnection(
      { resource, issuer },
      send,
      options.registration,
    )
    if (options.prompt) {
      target.searchParams.set("prompt", options.prompt)
    }
    if (options.maxAge !== undefined) {
      target.searchParams.set("max_age", String(options.maxAge))
    }
    if (options.omitResource) {
      target.searchParams.delete("resource")
    }
    const page = await app.app.request(target.href, { headers: { cookie, accept: "text/html" } })
    const url = new URL(page.headers.get("location") ?? "", origin)
    expect(url.pathname).toBe("/oauth/connect")
    return { query: url.search.slice(1), finish, clientId: registration.client_id, registration }
  }

  async function approve(
    cookie: string,
    grants: WorkspaceGrant[],
    request?: Awaited<ReturnType<typeof connect>>,
  ) {
    const { query, finish, clientId } = request ?? (await connect(cookie))
    const { body, status } = await app.call<{ redirect: string }>(
      "oauth/decide",
      { query, grants },
      cookie,
    )
    expect(status).toBe(200)
    const tokens = await finish(body.redirect)
    const id = decodeJwt(tokens.access_token).grant_id
    if (typeof id !== "string") {
      throw new Error("Missing grant ID")
    }
    if (!tokens.refresh_token) {
      throw new Error("Missing refresh token")
    }
    return { id, key: tokens.access_token, refreshToken: tokens.refresh_token, clientId }
  }

  async function refresh(
    { refreshToken, clientId }: { refreshToken: string; clientId: string },
    scope?: string,
  ) {
    return app.app.request(`${issuer}/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({
        client_id: clientId,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        ...(scope && { scope }),
        resource,
      }),
    })
  }

  async function rotate(access: Awaited<ReturnType<typeof approve>>) {
    const response = await refresh(access)
    expect(response.status).toBe(200)
    return z
      .object({ access_token: z.string(), refresh_token: z.string() })
      .parse(await response.json())
  }

  async function workspace(cookie: string, name: string) {
    const { body } = await app.call<{ id: string }>(
      "workspaces/create",
      { name, slug: crypto.randomUUID() },
      cookie,
    )
    return body.id
  }

  it("advertises only the dashboard resource and the read scope", async () => {
    const response = await app.app.request("/mcp", { method: "POST" })
    expect(response.status).toBe(401)
    expect(response.headers.get("www-authenticate")).toContain(origin + metadata)
    const invalid = await app.app.request("/mcp", {
      method: "POST",
      headers: { authorization: "Bearer invalid.access.token", origin: "https://client.example" },
    })
    expect(invalid.status).toBe(401)
    expect(invalid.headers.get("access-control-allow-origin")).toBe("*")
    expect(invalid.headers.get("access-control-expose-headers")?.toLowerCase()).toContain(
      "www-authenticate",
    )
    expect(invalid.headers.get("www-authenticate")).toContain(origin + metadata)
    const document = await app.app.request(metadata)
    expect(document.headers.get("access-control-allow-origin")).toBe("*")
    expect(await document.json()).toMatchObject({
      resource,
      authorization_servers: [issuer],
      scopes_supported: ["read"],
    })
    const discovery = await app.app.request("/.well-known/oauth-authorization-server/api/auth")
    const config = await discovery.json()
    expect(config).toMatchObject({
      issuer,
      code_challenge_methods_supported: ["S256"],
      scopes_supported: ["read", "offline_access"],
    })
    expect(config).not.toContainKey("dpop_signing_alg_values_supported")
    for (const [method, path] of [
      ["GET", "token"],
      ["POST", "admin/oauth2/create-client"],
      ["POST", "oauth2/consent"],
      ["POST", "oauth2/continue"],
      ["GET", "oauth2/get-clients"],
    ] as const) {
      expect((await app.app.request(`${issuer}/${path}`, { method })).status).toBe(404)
    }
  })

  it("signs in after discovery and limits reports to the two chosen workspaces", async () => {
    const pending = await connect()
    const { cookie, workspaceId } = await app.createOwner()
    const second = await workspace(cookie, "Second")
    const third = await workspace(cookie, "Third")
    const client = await app.call("oauth/client", { query: pending.query }, cookie)
    expect(client.body).toMatchObject({ name: "Traffic reports", redirectHost: "127.0.0.1:4141" })
    const { key } = await approve(
      cookie,
      [read(workspaceId), { ...read(second), scopes: ["stats:read"] }],
      pending,
    )
    const fourth = await workspace(cookie, "Fourth")
    expect(await app.tool(key, "listWorkspaces")).toMatchObject([
      { id: workspaceId },
      { id: second },
    ])
    for (const id of [workspaceId, second]) {
      expect(
        await app.tool(key, "getStats", { report: "workspace", workspaceId: id }),
      ).toMatchObject({
        clicks: 0,
      })
    }
    expect(await app.tool(key, "getStats", { report: "workspace" })).toContain(
      "Missing workspaceId",
    )
    expect(await app.tool(key, "listLinks", { workspaceId: second })).toContain("FORBIDDEN")
    for (const id of [third, fourth]) {
      expect(await app.tool(key, "getStats", { report: "workspace", workspaceId: id })).toContain(
        "FORBIDDEN",
      )
    }
    expect(
      (await app.rest("POST", `/workspaces/${workspaceId}/tags`, { key, body: { name: "No" } }))
        .status,
    ).toBe(403)
    expect((await app.call<unknown[]>("apiKeys/personal", undefined, cookie)).body).toEqual([])
  })

  it("keeps simultaneous approvals of the same client independent", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const other = await workspace(cookie, "Other")
    const first = await connect(cookie)
    const second = await connect(cookie, { registration: first.registration })
    expect(second.clientId).toBe(first.clientId)
    const [one, two] = await Promise.all([
      approve(cookie, [read(workspaceId), read(other)], first),
      approve(cookie, [read(other)], second),
    ])
    expect(one.id).not.toBe(two.id)
    expect(await app.tool(two.key, "listWorkspaces")).toMatchObject([{ id: other }])
    expect(
      (await app.call("oauth/revokePersonal", { id: one.id, workspaceId: other }, cookie)).status,
    ).toBe(200)
    expect(await app.tool(one.key, "listWorkspaces")).toMatchObject([{ id: workspaceId }])
    expect((await app.call("oauth/revokePersonal", { id: one.id }, cookie)).status).toBe(200)
    expect((await refresh(one)).status).toBe(400)
    expect((await refresh(two)).status).toBe(200)
  })

  for (const [name, options] of [
    ["prompt=login", { prompt: "login" }],
    ["max_age=0", { maxAge: 0 }],
    ["an expired max_age with consent", { maxAge: 1, prompt: "consent" }],
  ] as const) {
    it(`requires a fresh sign-in for ${name} and accepts the original query`, async () => {
      const email = `${crypto.randomUUID()}@example.com`
      const { cookie } = await app.signUp(email)
      const workspaceId = await workspace(cookie, "Reports")
      const grants = [read(workspaceId)]
      const now = Date.now()
      try {
        setSystemTime(now + 2_000)
        const pending = await connect(cookie, options)
        const { query } = pending
        expect((await app.call("oauth/client", { query }, cookie)).body).toMatchObject({
          requiresLogin: true,
        })
        expect((await app.call("oauth/decide", { query, grants }, cookie)).status).toBe(400)
        setSystemTime(now + 3_000)
        const fresh = await app.signIn(email)
        setSystemTime(now + 5_000)
        expect((await app.call("oauth/client", { query }, fresh.cookie)).body).toMatchObject({
          requiresLogin: false,
        })
        const access = await approve(fresh.cookie, grants, pending)
        expect(await app.tool(access.key, "listWorkspaces")).toMatchObject([{ id: workspaceId }])
      } finally {
        setSystemTime()
      }
    })
  }

  it("accepts a recent session within max_age", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const pending = await connect(cookie, { maxAge: 300 })
    await approve(cookie, [read(workspaceId)], pending)
  })

  it("respects prompt=none when the client needs a fresh session", async () => {
    const { cookie } = await app.createOwner()
    const { target } = await startConnection({ resource, issuer }, send)
    target.searchParams.set("prompt", "none")
    target.searchParams.set("max_age", "0")
    const response = await send(target.href, { headers: { cookie, accept: "text/html" } })
    const redirect = new URL(response.headers.get("location") ?? "", origin)
    expect(redirect.searchParams.get("error")).toBe("login_required")
  })

  it("rejects unsupported prompts before opening the workspace picker", async () => {
    const { target } = await startConnection({ resource, issuer }, send)
    for (const prompt of ["create", "login create", "select_account"]) {
      target.searchParams.set("prompt", prompt)
      for (const response of [
        await send(target.href),
        await send(`${issuer}/oauth2/authorize`, { method: "POST", body: target.searchParams }),
      ]) {
        expect(response.status).toBe(400)
        expect(await response.json()).toMatchObject({ error: "invalid_request" })
      }
    }
  })

  it("rejects forged choices and lets the user deny without leaving a connection", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const { query } = await connect(cookie)
    const invalid = query.replace("4141", "4142")
    expect((await app.call("oauth/client", { query: invalid }, cookie)).status).toBe(400)
    expect(
      (await app.call("oauth/decide", { query: invalid, grants: [read(workspaceId)] }, cookie))
        .status,
    ).toBe(400)
    for (const grants of [
      [],
      [read(workspaceId), read(workspaceId)],
      [{ ...read(workspaceId), scopes: ["domains:write"] }],
    ]) {
      expect((await app.call("oauth/decide", { query, grants }, cookie)).status).toBe(400)
    }
    const other = await app.createOwner()
    const grants = [read(workspaceId), read(other.workspaceId)]
    expect((await app.call("oauth/decide", { query, grants }, cookie)).status).toBe(403)
    const denied = await app.call<{ redirect: string }>(
      "oauth/decide",
      { query, grants: null },
      cookie,
    )
    expect(new URL(denied.body.redirect).searchParams.get("error")).toBe("access_denied")
    expect((await app.call<unknown[]>("oauth/personal", undefined, cookie)).body).toEqual([])
  })

  it("requires the dashboard audience and the account that approved the connection", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const { key } = await approve(cookie, [read(workspaceId)])
    const auth = createAuth({ db: app.db, baseURL: origin, secret: TEST_AUTH_SECRET })
    const claims = decodeJwt(key)
    const { token } = await auth.api.signJWT({ body: { payload: claims } })
    expect((await app.rest("GET", "/workspaces", { key: token })).status).toBe(200)
    for (const change of [{ aud: origin }, { sub: undefined }, { sub: crypto.randomUUID() }]) {
      const invalid = await auth.api.signJWT({ body: { payload: { ...claims, ...change } } })
      expect((await app.rest("GET", "/workspaces", { key: invalid.token })).status).toBe(401)
    }
  })

  it("recovers a lost refresh response only for a matching retry within 30 seconds", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const access = await approve(cookie, [read(workspaceId)])
    const now = Date.now()
    try {
      setSystemTime(now)
      const tokens = await rotate(access)
      expect(tokens.refresh_token).not.toBe(access.refreshToken)
      expect(decodeJwt(tokens.access_token).grant_id).toBe(access.id)
      const mismatch = await refresh(access, "read")
      expect(mismatch.status).toBe(400)
      expect(await mismatch.json()).toMatchObject({ error: "invalid_grant" })
      setSystemTime(now + 29_000)
      expect(await rotate(access)).toEqual(tokens)
      expect(await app.tool(tokens.access_token, "listLinks")).toMatchObject({ total: 0 })
      setSystemTime(now + 31_000)
      const expired = await refresh(access)
      expect(expired.status).toBe(400)
      expect(await expired.json()).toMatchObject({ error: "invalid_grant" })
    } finally {
      setSystemTime()
    }
  })

  async function revoke(clientId: string, token: string) {
    const response = await send(`${issuer}/oauth2/revoke`, {
      method: "POST",
      body: new URLSearchParams({ client_id: clientId, token, token_type_hint: "refresh_token" }),
    })
    return response.status
  }

  it("ignores a refresh revocation from a different registered client", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const access = await approve(cookie, [read(workspaceId)])
    const other = await connect(cookie)
    expect(other.clientId).not.toBe(access.clientId)
    expect(await revoke(other.clientId, access.refreshToken)).toBe(200)
    expect(await app.tool(access.key, "listWorkspaces")).toMatchObject([{ id: workspaceId }])
    await rotate(access)
  })

  for (const event of ["late retry", "revocation"]) {
    it(`ends only the affected connection immediately after a ${event}`, async () => {
      const owner = await app.createOwner()
      const { cookie, workspaceId } = owner
      const personal = await app.createKey(owner)
      const other = await workspace(cookie, "Other")
      const first = await connect(cookie)
      const second = await connect(cookie, { registration: first.registration })
      const one = await approve(cookie, [read(workspaceId)], first)
      const two = await approve(cookie, [read(other)], second)
      expect(one.id).not.toBe(two.id)
      expect(one.clientId).toBe(two.clientId)
      const [rotated, independent] = await Promise.all([rotate(one), rotate(two)])

      async function expectDisconnected() {
        for (const key of [one.key, rotated.access_token]) {
          expect((await app.rest("GET", "/workspaces", { key })).status).toBe(401)
        }
        expect(await app.db.credential.findUnique({ where: { id: one.id } })).toBeNull()
        expect((await refresh(one)).status).toBe(400)
        expect((await refresh({ ...one, refreshToken: rotated.refresh_token })).status).toBe(400)
        expect(await app.tool(independent.access_token, "listWorkspaces")).toMatchObject([
          { id: other },
        ])
        expect(await app.tool(personal, "listWorkspaces")).toMatchObject([{ id: workspaceId }])
      }

      try {
        if (event === "late retry") {
          setSystemTime(Date.now() + 31_000)
          expect((await refresh(one)).status).toBe(400)
        } else {
          expect(await revoke(one.clientId, rotated.refresh_token)).toBe(200)
          await expectDisconnected()
          expect(await revoke(one.clientId, rotated.refresh_token)).toBe(400)
        }
        await expectDisconnected()
        const remaining = await rotate({ ...two, refreshToken: independent.refresh_token })
        expect(await app.tool(remaining.access_token, "listWorkspaces")).toMatchObject([
          { id: other },
        ])
      } finally {
        setSystemTime()
      }
    })
  }

  it("renews refresh tokens for 90 days and rejects expired ones", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const access = await approve(cookie, [read(workspaceId)])
    const now = Date.now()
    try {
      setSystemTime(now + 89 * DAY_MS)
      const tokens = await rotate(access)
      const renewed = await app.db.oauthRefreshToken.findFirstOrThrow({
        where: { referenceId: access.id, revoked: null },
      })
      expect(renewed.expiresAt.getTime() - renewed.createdAt.getTime()).toBe(90 * DAY_MS)
      setSystemTime(now + 180 * DAY_MS)
      expect((await refresh({ ...access, refreshToken: tokens.refresh_token })).status).toBe(400)
    } finally {
      setSystemTime()
    }
  })

  it("keeps a write receipt across refresh and refuses deletion", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const access = await approve(cookie, [
      { ...read(workspaceId), scopes: ["tags:write", "links:write"] },
    ])
    const path = `/workspaces/${workspaceId}`
    function create(key: string) {
      return app.app.request(`/api/v1${path}/tags`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          "Idempotency-Key": "new-tag",
        },
        body: JSON.stringify({ name: "Launch" }),
      })
    }
    const original = await create(access.key)
    expect(original.status).toBe(201)
    const text = await original.text()
    const { access_token: key } = await rotate(access)
    const replay = await create(key)
    expect(replay.headers.get("Idempotent-Replayed")).toBe("true")
    expect(await replay.text()).toBe(text)
    expect((await app.rest("DELETE", `${path}/tags/${JSON.parse(text).id}`, { key })).status).toBe(
      403,
    )
    expect((await app.rest("DELETE", `${path}/links/${crypto.randomUUID()}`, { key })).status).toBe(
      403,
    )
    expect((await app.call("oauth/revokePersonal", { id: access.id }, cookie)).status).toBe(200)
    for (const token of [access.key, key]) {
      expect((await app.rest("GET", "/workspaces", { key: token })).status).toBe(401)
    }
    expect(await app.db.oauthRefreshToken.count({ where: { referenceId: access.id } })).toBe(0)
  })

  it("keeps a removed workspace inaccessible after a refresh and rejoining", async () => {
    const owner = await app.createOwner()
    const other = await app.createOwner()
    const { userId } = await app.db.membership.findFirstOrThrow({
      where: { workspaceId: owner.workspaceId },
    })
    const member = { workspaceId: other.workspaceId, userId }
    await app.db.membership.create({ data: { ...member, role: "admin" } })
    const access = await approve(owner.cookie, [read(owner.workspaceId), read(other.workspaceId)])
    const { body } = await app.call<unknown[]>(
      "oauth/list",
      { workspaceId: other.workspaceId },
      other.cookie,
    )
    expect(body).toMatchObject([{ id: access.id, name: "Traffic reports" }])
    expect(JSON.stringify(body)).not.toContain(owner.workspaceId)
    expect((await app.call("oauth/revokePersonal", { id: access.id }, other.cookie)).status).toBe(
      404,
    )
    expect(
      (await app.call("members/updateRole", { ...member, role: "member" }, other.cookie)).status,
    ).toBe(200)
    expect(
      await app.tool(access.key, "listLinks", { workspaceId: other.workspaceId }),
    ).toMatchObject({
      total: 0,
    })
    const { query } = await connect(owner.cookie)
    expect(
      (await app.call("oauth/decide", { query, grants: [read(other.workspaceId)] }, owner.cookie))
        .status,
    ).toBe(403)
    expect((await app.call("members/remove", member, other.cookie)).status).toBe(200)
    await app.db.membership.create({ data: { ...member, role: "admin" } })
    const { access_token: key } = await rotate(access)
    expect(await app.tool(key, "listWorkspaces")).toMatchObject([{ id: owner.workspaceId }])
    expect(await app.tool(key, "listLinks")).toMatchObject({ total: 0 })
    expect(await app.tool(key, "listLinks", { workspaceId: other.workspaceId })).toContain(
      "FORBIDDEN",
    )
  })

  it("revokes only local access and ends the last grant with its restricted domain", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const second = await workspace(cookie, "Other")
    const domain = await app.createDomain(second)
    const outside = await app.createDomain(second)
    const access = await approve(cookie, [
      read(workspaceId),
      { ...read(second), domainId: domain.id },
    ])
    expect((await app.call("oauth/revoke", { workspaceId, id: access.id }, cookie)).status).toBe(
      200,
    )
    expect(await app.tool(access.key, "listLinks", { domainId: outside.id })).toContain("FORBIDDEN")
    expect(await app.tool(access.key, "listLinks", { domainId: domain.id })).toMatchObject({
      total: 0,
    })
    await app.db.domain.delete({ where: { id: domain.id } })
    expect((await app.rest("GET", "/workspaces", { key: access.key })).status).toBe(401)
    expect((await refresh(access)).status).toBe(400)
  })

  it("defaults the resource, rejects expired tokens and cleans up unused registrations", async () => {
    const { cookie, workspaceId } = await app.createOwner()
    const unused = await connect(cookie)
    const access = await approve(
      cookie,
      [read(workspaceId)],
      await connect(cookie, { omitResource: true }),
    )
    expect(await app.tool(access.key, "listLinks")).toMatchObject({ total: 0 })
    try {
      setSystemTime(new Date(Date.now() + DAY_MS * 2))
      expect((await app.rest("GET", "/workspaces", { key: access.key })).status).toBe(401)
      expect((await app.call("oauth/client", { query: unused.query }, cookie)).status).toBe(400)
      await createJobs(app)["oauth-cleanup"].run()
      expect(await app.db.oauthClient.count({ where: { clientId: unused.clientId } })).toBe(0)
      expect(await app.db.oauthClient.count({ where: { clientId: access.clientId } })).toBe(1)
    } finally {
      setSystemTime()
    }
  })
})
