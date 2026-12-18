import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import type { MembershipRole } from "@slype/database/client"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createTestApp } from "../../test-app"

describe.skipIf(skipWithoutPostgres)("workspaces", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let sequence = 0

  /** Signs up a new user, so every test owns its data. */
  async function createUser() {
    sequence += 1
    const email = `user-${sequence}@acme.com`
    const { cookie } = await testApp.signUp(email)
    const { id } = await testApp.db.user.findUniqueOrThrow({ where: { email } })

    return { id, cookie }
  }

  async function createWorkspace(cookie: string, slug = `workspace-${(sequence += 1)}`) {
    const { body } = await testApp.call("workspaces/create", { name: "Acme", slug }, cookie)

    return { id: String(body.id), slug: String(body.slug) }
  }

  /** A user who holds `role` in a workspace that someone else owns. */
  async function createMember(role: MembershipRole) {
    const owner = await createUser()
    const workspace = await createWorkspace(owner.cookie)
    const user = await createUser()

    await testApp.db.membership.create({
      data: { userId: user.id, workspaceId: workspace.id, role },
    })

    return { cookie: user.cookie, workspaceId: workspace.id }
  }

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  describe("happy paths", () => {
    it("should let a new user sign up, create a workspace and call a protected procedure", async () => {
      const { cookie } = await testApp.signUp("founder@acme.com")

      const created = await testApp.call(
        "workspaces/create",
        { name: "Acme", slug: "acme" },
        cookie,
      )
      const fetched = await testApp.call("workspaces/get", { workspaceId: created.body.id }, cookie)

      expect(created.status).toBe(200)
      expect(fetched.status).toBe(200)
      expect(fetched.body).toMatchObject({ name: "Acme", slug: "acme", role: "owner" })
    })

    it("should list only the caller's workspaces, with the newest one active", async () => {
      const { cookie } = await createUser()
      const first = await createWorkspace(cookie)
      const second = await createWorkspace(cookie)

      const { body } = await testApp.call("workspaces/listOwn", undefined, cookie)

      expect(body).toMatchObject([
        { id: first.id, role: "owner", isActive: false },
        { id: second.id, role: "owner", isActive: true },
      ])
    })

    it("should switch the active workspace", async () => {
      const { cookie } = await createUser()
      const first = await createWorkspace(cookie)
      await createWorkspace(cookie)

      const switched = await testApp.call("workspaces/switch", { workspaceId: first.id }, cookie)
      const { body } = await testApp.call("workspaces/listOwn", undefined, cookie)

      expect(switched.status).toBe(200)
      expect(body).toMatchObject([{ isActive: true }, { isActive: false }])
    })

    it("should let an admin rename a workspace", async () => {
      const { cookie, workspaceId } = await createMember("admin")

      const { status, body } = await testApp.call(
        "workspaces/update",
        { workspaceId, name: "Renamed" },
        cookie,
      )

      expect(status).toBe(200)
      expect(body.name).toBe("Renamed")
    })

    it("should let an admin change a workspace's slug", async () => {
      const { cookie, workspaceId } = await createMember("admin")

      const { status, body } = await testApp.call(
        "workspaces/update",
        { workspaceId, slug: "renamed-slug" },
        cookie,
      )

      expect(status).toBe(200)
      expect(body).toMatchObject({ name: "Acme", slug: "renamed-slug" })
    })

    it("should start a workspace on UTC when it names no zone", async () => {
      const { cookie } = await createUser()
      const { id } = await createWorkspace(cookie)

      const { body } = await testApp.call("workspaces/get", { workspaceId: id }, cookie)

      expect(body.timezone).toBe("UTC")
    })

    it("should let an admin change the time zone, stored in its canonical spelling", async () => {
      const { cookie, workspaceId } = await createMember("admin")

      const { status, body } = await testApp.call(
        "workspaces/update",
        { workspaceId, timezone: "europe/warsaw" },
        cookie,
      )
      const { body: list } = await testApp.call<{ id: string; timezone: string }[]>(
        "workspaces/listOwn",
        {},
        cookie,
      )

      expect(status).toBe(200)
      expect(body.timezone).toBe("Europe/Warsaw")
      expect(list.find(({ id }) => id === workspaceId)?.timezone).toBe("Europe/Warsaw")
    })

    it("should let the owner delete a workspace", async () => {
      const { cookie } = await createUser()
      const workspace = await createWorkspace(cookie)

      const { status } = await testApp.call(
        "workspaces/delete",
        { workspaceId: workspace.id },
        cookie,
      )
      const { body } = await testApp.call<unknown[]>("workspaces/listOwn", undefined, cookie)

      expect(status).toBe(200)
      expect(body).toEqual([])
    })
  })

  describe("sad paths", () => {
    it("should answer 401 on every procedure without a session", async () => {
      const workspaceId = "019a0000-0000-7000-8000-000000000000"
      const calls = [
        await testApp.call("workspaces/listOwn"),
        await testApp.call("workspaces/create", { name: "Acme", slug: "signed-out" }),
        await testApp.call("workspaces/get", { workspaceId }),
        await testApp.call("workspaces/switch", { workspaceId }),
        await testApp.call("workspaces/update", { workspaceId, name: "Renamed" }),
        await testApp.call("workspaces/delete", { workspaceId }),
      ]

      expect(calls.map(({ status }) => status)).toEqual([401, 401, 401, 401, 401, 401])
    })

    it("should answer 403 when a member of one workspace reads another", async () => {
      const { cookie } = await createUser()
      await createWorkspace(cookie)
      const stranger = await createUser()
      const other = await createWorkspace(stranger.cookie)

      const { status, body } = await testApp.call(
        "workspaces/get",
        { workspaceId: other.id },
        cookie,
      )

      expect(status).toBe(403)
      expect(body).toMatchObject({ code: "FORBIDDEN" })
      expect(JSON.stringify(body)).not.toContain(other.slug)
    })

    it("should answer 403 on every workspace procedure for a stranger", async () => {
      const owner = await createUser()
      const { id: workspaceId } = await createWorkspace(owner.cookie)
      const { cookie } = await createUser()

      const calls = [
        await testApp.call("workspaces/get", { workspaceId }, cookie),
        await testApp.call("workspaces/switch", { workspaceId }, cookie),
        await testApp.call("workspaces/update", { workspaceId, name: "Taken over" }, cookie),
        await testApp.call("workspaces/delete", { workspaceId }, cookie),
      ]
      const workspace = await testApp.db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })

      expect(calls.map(({ status }) => status)).toEqual([403, 403, 403, 403])
      expect(workspace.name).toBe("Acme")
    })

    it.each(["Mars/Olympus", "+01:00", "", "Europe/Warsaw; DROP TABLE"])(
      "should answer 400 to the time zone %p",
      async timezone => {
        const { cookie, workspaceId } = await createMember("admin")

        const { status } = await testApp.call(
          "workspaces/update",
          { workspaceId, timezone },
          cookie,
        )

        expect(status).toBe(400)
      },
    )

    it("should answer 403 for a workspace that does not exist", async () => {
      const { cookie } = await createUser()

      const { status } = await testApp.call(
        "workspaces/get",
        { workspaceId: "019a0000-0000-7000-8000-000000000000" },
        cookie,
      )

      expect(status).toBe(403)
    })

    it("should answer 403 when a member renames a workspace", async () => {
      const { cookie, workspaceId } = await createMember("member")

      const { status } = await testApp.call(
        "workspaces/update",
        { workspaceId, name: "Renamed" },
        cookie,
      )

      expect(status).toBe(403)
    })

    it("should answer 403 when an admin deletes a workspace", async () => {
      const { cookie, workspaceId } = await createMember("admin")

      const { status } = await testApp.call("workspaces/delete", { workspaceId }, cookie)

      expect(status).toBe(403)
    })

    it("should answer 409 for a slug that is taken", async () => {
      const { cookie } = await createUser()
      const { slug } = await createWorkspace(cookie)

      const { status } = await testApp.call("workspaces/create", { name: "Copy", slug }, cookie)

      expect(status).toBe(409)
    })

    it("should answer 409 when an update takes a slug another workspace holds", async () => {
      const { cookie } = await createUser()
      const { slug } = await createWorkspace(cookie)
      const { id: workspaceId } = await createWorkspace(cookie)

      const { status } = await testApp.call("workspaces/update", { workspaceId, slug }, cookie)
      const workspace = await testApp.db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })

      expect(status).toBe(409)
      expect(workspace.slug).not.toBe(slug)
    })

    it("should answer 400 for a slug with capitals", async () => {
      const { cookie } = await createUser()

      const { status } = await testApp.call(
        "workspaces/create",
        { name: "Acme", slug: "Acme" },
        cookie,
      )

      expect(status).toBe(400)
    })

    it("should refuse a call without the CSRF header", async () => {
      const { cookie } = await createUser()

      const response = await testApp.app.request("/api/rpc/workspaces/listOwn", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ meta: [] }),
      })

      expect(response.status).toBe(403)
    })
  })

  describe("edge cases", () => {
    it("should return no workspaces for a new user", async () => {
      const { cookie } = await createUser()

      const { status, body } = await testApp.call<unknown[]>(
        "workspaces/listOwn",
        undefined,
        cookie,
      )

      expect(status).toBe(200)
      expect(body).toEqual([])
    })

    it("should fall back to the first workspace after the active one is deleted", async () => {
      const { cookie } = await createUser()
      const first = await createWorkspace(cookie)
      const second = await createWorkspace(cookie)

      await testApp.call("workspaces/delete", { workspaceId: second.id }, cookie)
      const { body } = await testApp.call("workspaces/listOwn", undefined, cookie)

      expect(body).toMatchObject([{ id: first.id, isActive: true }])
    })

    it("should fall back to the first workspace after losing the active one", async () => {
      const { id, cookie } = await createUser()
      const first = await createWorkspace(cookie)
      const owner = await createUser()
      const shared = await createWorkspace(owner.cookie)
      await testApp.db.membership.create({ data: { userId: id, workspaceId: shared.id } })

      await testApp.call("workspaces/switch", { workspaceId: shared.id }, cookie)
      await testApp.db.membership.deleteMany({ where: { userId: id, workspaceId: shared.id } })
      const { body } = await testApp.call("workspaces/listOwn", undefined, cookie)

      expect(body).toMatchObject([{ id: first.id, isActive: true }])
    })

    it("should end access at once when a membership is removed", async () => {
      const { id, cookie } = await createUser()
      const owner = await createUser()
      const { id: workspaceId } = await createWorkspace(owner.cookie)
      await testApp.db.membership.create({ data: { userId: id, workspaceId } })

      await testApp.db.membership.deleteMany({ where: { userId: id, workspaceId } })
      const { status } = await testApp.call("workspaces/get", { workspaceId }, cookie)

      expect(status).toBe(403)
    })
  })
})
