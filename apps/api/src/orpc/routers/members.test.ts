import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import type { MembershipRole } from "@slype/database/client"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createInviteToken } from "../../lib/invites"
import { createTestApp, TEST_AUTH_SECRET } from "../../test-app"
import { addWorkspaceGrant } from "../grants"

const EIGHT_DAYS_MS = 8 * 24 * 60 * 60 * 1000

describe.skipIf(skipWithoutPostgres)("members", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  async function createUser() {
    const email = `${crypto.randomUUID()}@acme.com`
    const { cookie } = await testApp.signUp(email)
    const { id } = await testApp.db.user.findUniqueOrThrow({ where: { email } })

    return { id, email, cookie }
  }

  async function addUser(workspaceId: string, role: MembershipRole) {
    const user = await createUser()

    await testApp.db.membership.create({ data: { workspaceId, userId: user.id, role } })

    return user
  }

  async function createWorkspace() {
    const owner = await testApp.createOwner()
    const { userId } = await testApp.db.membership.findFirstOrThrow({
      where: { workspaceId: owner.workspaceId },
    })

    return { ...owner, ownerId: userId }
  }

  async function createInvite(workspaceId: string, cookie: string, role: MembershipRole) {
    const { body } = await testApp.call<{ token: string }>(
      "members/createInvite",
      { workspaceId, role },
      cookie,
    )

    return body.token
  }

  /** Resolves once another connection is waiting on a row lock, so a test fixes the order. */
  async function waitForBlockedQuery() {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const [{ blocked }] = await testApp.db.$queryRaw<[{ blocked: number }]>`
        SELECT count(*)::int AS "blocked" FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`

      if (blocked > 0) {
        return
      }

      await Bun.sleep(10)
    }

    throw new Error("No query blocked on the lock.")
  }

  function getRole(workspaceId: string, userId: string) {
    return testApp.db.membership
      .findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
      .then(membership => membership?.role)
  }

  describe("happy paths", () => {
    it("should list members with their roles and key counts", async () => {
      const { cookie, workspaceId, ownerId } = await createWorkspace()
      const member = await addUser(workspaceId, "member")
      await testApp.createKey({ cookie, workspaceId })

      const { status, body } = await testApp.call("members/list", { workspaceId }, member.cookie)

      expect(status).toBe(200)
      expect(body).toMatchObject([
        { userId: ownerId, role: "owner", apiKeyCount: 1 },
        { userId: member.id, email: member.email, role: "member", apiKeyCount: 0 },
      ])
    })

    it("should let a second user join through an invite link", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const token = await createInvite(workspaceId, cookie, "admin")
      const guest = await createUser()

      const preview = await testApp.call("members/getInvite", { token }, guest.cookie)
      const accepted = await testApp.call("members/acceptInvite", { token }, guest.cookie)

      expect(preview.body).toMatchObject({
        workspaceName: "Acme",
        inviterName: "Test User",
        role: "admin",
        isMember: false,
      })
      expect(accepted.status).toBe(200)
      expect(await getRole(workspaceId, guest.id)).toBe("admin")
    })

    it("should open the joined workspace in that session", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const token = await createInvite(workspaceId, cookie, "member")
      const guest = await testApp.createOwner()

      await testApp.call("members/acceptInvite", { token }, guest.cookie)
      const { body } = await testApp.call<{ id: string; isActive: boolean }[]>(
        "workspaces/list",
        undefined,
        guest.cookie,
      )

      expect(body.find(({ isActive }) => isActive)?.id).toBe(workspaceId)
    })

    it("should let an owner promote a member to owner", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const member = await addUser(workspaceId, "member")

      const { status } = await testApp.call(
        "members/updateRole",
        { workspaceId, userId: member.id, role: "owner" },
        cookie,
      )

      expect(status).toBe(200)
      expect(await getRole(workspaceId, member.id)).toBe("owner")
    })

    it("should let an admin change a member and another admin", async () => {
      const { workspaceId } = await createWorkspace()
      const admin = await addUser(workspaceId, "admin")
      const otherAdmin = await addUser(workspaceId, "admin")

      const { status } = await testApp.call(
        "members/updateRole",
        { workspaceId, userId: otherAdmin.id, role: "member" },
        admin.cookie,
      )

      expect(status).toBe(200)
      expect(await getRole(workspaceId, otherAdmin.id)).toBe("member")
    })

    it("should end a removed member's access at once", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const member = await addUser(workspaceId, "member")

      const removed = await testApp.call(
        "members/remove",
        { workspaceId, userId: member.id },
        cookie,
      )
      const after = await testApp.call("workspaces/get", { workspaceId }, member.cookie)

      expect(removed.status).toBe(200)
      expect(after.status).toBe(403)
    })

    it("should revoke the keys a removed admin created and keep the others", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const admin = await addUser(workspaceId, "admin")
      const adminKey = await testApp.createKey({ cookie: admin.cookie, workspaceId })
      const ownerKey = await testApp.createKey({ cookie, workspaceId })

      await testApp.call("members/remove", { workspaceId, userId: admin.id }, cookie)
      const refused = await testApp.rest("GET", `/workspaces/${workspaceId}/links`, {
        key: adminKey,
      })
      const accepted = await testApp.rest("GET", `/workspaces/${workspaceId}/links`, {
        key: ownerKey,
      })

      expect(refused.status).toBe(401)
      expect(accepted.status).toBe(200)
    })

    it("should revoke a leaving admin's keys too", async () => {
      const { workspaceId } = await createWorkspace()
      const admin = await addUser(workspaceId, "admin")
      await testApp.createKey({ cookie: admin.cookie, workspaceId })

      const { status } = await testApp.call("members/leave", { workspaceId }, admin.cookie)

      expect(status).toBe(200)
      expect(await testApp.db.workspaceGrant.count({ where: { workspaceId } })).toBe(0)
    })

    it("should remove domain administration permanently on demotion and keep member scopes", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const admin = await addUser(workspaceId, "admin")
      const actor = { cookie: admin.cookie, workspaceId }
      const key = await testApp.createKey(actor, { scopes: ["links:read", "domains:write"] })
      const onlyDomains = await testApp.createKey(actor, { scopes: ["domains:write"] })
      const change = { workspaceId, userId: admin.id }
      const path = `/workspaces/${workspaceId}`

      await testApp.call("members/updateRole", { ...change, role: "member" }, cookie)
      expect(await getRole(workspaceId, admin.id)).toBe("member")
      expect((await testApp.rest("GET", `${path}/links`, { key })).status).toBe(200)
      expect((await testApp.rest("GET", "/workspaces", { key: onlyDomains })).status).toBe(401)

      await testApp.call("members/updateRole", { ...change, role: "admin" }, cookie)
      expect(await getRole(workspaceId, admin.id)).toBe("admin")
      expect((await testApp.rest("GET", "/workspaces", { key })).body).toMatchObject([
        { scopes: ["links:read"] },
      ])
      const create = await testApp.rest("POST", `${path}/domains`, {
        key,
        body: { hostname: "go.example.com" },
      })
      expect(create.status).toBe(403)
    })

    it("should let an owner leave when another owner remains", async () => {
      const { cookie, workspaceId, ownerId } = await createWorkspace()
      await addUser(workspaceId, "owner")

      const { status } = await testApp.call("members/leave", { workspaceId }, cookie)

      expect(status).toBe(200)
      expect(await getRole(workspaceId, ownerId)).toBeUndefined()
    })
  })

  describe("sad paths", () => {
    it("should stop a member from managing members", async () => {
      const { workspaceId, ownerId } = await createWorkspace()
      const member = await addUser(workspaceId, "member")
      const other = await addUser(workspaceId, "member")

      const invite = await testApp.call(
        "members/createInvite",
        { workspaceId, role: "member" },
        member.cookie,
      )
      const update = await testApp.call(
        "members/updateRole",
        { workspaceId, userId: other.id, role: "admin" },
        member.cookie,
      )
      const remove = await testApp.call(
        "members/remove",
        { workspaceId, userId: ownerId },
        member.cookie,
      )

      expect([invite.status, update.status, remove.status]).toEqual([403, 403, 403])
    })

    it("should stop an admin from making anyone an owner", async () => {
      const { workspaceId } = await createWorkspace()
      const admin = await addUser(workspaceId, "admin")
      const member = await addUser(workspaceId, "member")

      const invite = await testApp.call(
        "members/createInvite",
        { workspaceId, role: "owner" },
        admin.cookie,
      )
      const update = await testApp.call(
        "members/updateRole",
        { workspaceId, userId: member.id, role: "owner" },
        admin.cookie,
      )

      expect([invite.status, update.status]).toEqual([403, 403])
      expect(await getRole(workspaceId, member.id)).toBe("member")
    })

    it("should stop an admin from changing or removing an owner", async () => {
      const { workspaceId, ownerId } = await createWorkspace()
      await addUser(workspaceId, "owner")
      const admin = await addUser(workspaceId, "admin")

      const update = await testApp.call(
        "members/updateRole",
        { workspaceId, userId: ownerId, role: "member" },
        admin.cookie,
      )
      const remove = await testApp.call(
        "members/remove",
        { workspaceId, userId: ownerId },
        admin.cookie,
      )

      expect([update.status, remove.status]).toEqual([403, 403])
      expect(await getRole(workspaceId, ownerId)).toBe("owner")
    })

    it("should refuse every route that would lose the last owner", async () => {
      const { cookie, workspaceId, ownerId } = await createWorkspace()

      const demote = await testApp.call(
        "members/updateRole",
        { workspaceId, userId: ownerId, role: "admin" },
        cookie,
      )
      const remove = await testApp.call("members/remove", { workspaceId, userId: ownerId }, cookie)
      const leave = await testApp.call("members/leave", { workspaceId }, cookie)

      expect([demote.status, remove.status, leave.status]).toEqual([409, 409, 409])
      expect(await getRole(workspaceId, ownerId)).toBe("owner")
    })

    it("should answer 404 for someone outside the workspace", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const stranger = await createUser()

      const { status } = await testApp.call(
        "members/remove",
        { workspaceId, userId: stranger.id },
        cookie,
      )

      expect(status).toBe(404)
    })

    it("should refuse a stranger who reads the member list", async () => {
      const { workspaceId } = await createWorkspace()
      const stranger = await createUser()

      const { status } = await testApp.call("members/list", { workspaceId }, stranger.cookie)

      expect(status).toBe(403)
    })

    it("should refuse a forged invite", async () => {
      const { workspaceId, ownerId } = await createWorkspace()
      const token = createInviteToken("another-secret", {
        workspaceId,
        invitedById: ownerId,
        role: "owner",
      })
      const guest = await createUser()

      const { status } = await testApp.call("members/acceptInvite", { token }, guest.cookie)

      expect(status).toBe(400)
      expect(await getRole(workspaceId, guest.id)).toBeUndefined()
    })

    it("should refuse an expired invite", async () => {
      const { workspaceId, ownerId } = await createWorkspace()
      const invite = { workspaceId, invitedById: ownerId, role: "member" as const }
      const token = createInviteToken(TEST_AUTH_SECRET, invite, Date.now() - EIGHT_DAYS_MS)
      const guest = await createUser()

      const { status, body } = await testApp.call("members/acceptInvite", { token }, guest.cookie)

      expect(status).toBe(400)
      expect(body.message).toBe("This invite link has expired. Ask for a new one.")
    })

    it("should need a session to accept an invite", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const token = await createInvite(workspaceId, cookie, "member")

      const { status } = await testApp.call("members/acceptInvite", { token })

      expect(status).toBe(401)
    })

    it("should suspend an invite while its inviter is removed", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const admin = await addUser(workspaceId, "admin")
      const token = await createInvite(workspaceId, admin.cookie, "admin")
      await testApp.call("members/remove", { workspaceId, userId: admin.id }, cookie)
      const guest = await createUser()

      const { status } = await testApp.call("members/acceptInvite", { token }, guest.cookie)

      expect(status).toBe(400)
    })

    it("should suspend an invite while its inviter can't grant the role", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const admin = await addUser(workspaceId, "admin")
      const token = await createInvite(workspaceId, admin.cookie, "member")
      await testApp.call(
        "members/updateRole",
        { workspaceId, userId: admin.id, role: "member" },
        cookie,
      )
      const guest = await createUser()

      const { status } = await testApp.call("members/acceptInvite", { token }, guest.cookie)

      expect(status).toBe(400)
    })

    it("should resume a suspended invite when its inviter regains the right", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const admin = await addUser(workspaceId, "admin")
      const token = await createInvite(workspaceId, admin.cookie, "member")
      const change = { workspaceId, userId: admin.id }
      const guest = await createUser()

      await testApp.call("members/updateRole", { ...change, role: "member" }, cookie)
      const suspended = await testApp.call("members/acceptInvite", { token }, guest.cookie)
      await testApp.call("members/updateRole", { ...change, role: "admin" }, cookie)
      const resumed = await testApp.call("members/acceptInvite", { token }, guest.cookie)

      expect([suspended.status, resumed.status]).toEqual([400, 200])
    })

    it("should refuse a used invite from a second person", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const token = await createInvite(workspaceId, cookie, "member")
      const first = await createUser()
      const second = await createUser()

      await testApp.call("members/acceptInvite", { token }, first.cookie)
      const { status, body } = await testApp.call("members/acceptInvite", { token }, second.cookie)

      expect(status).toBe(400)
      expect(body.message).toBe("This invite link was already used. Ask for a new one.")
    })

    it("should stop a removed member from rejoining with their old link", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const token = await createInvite(workspaceId, cookie, "admin")
      const guest = await createUser()

      await testApp.call("members/acceptInvite", { token }, guest.cookie)
      await testApp.call("members/remove", { workspaceId, userId: guest.id }, cookie)
      const { status } = await testApp.call("members/acceptInvite", { token }, guest.cookie)

      expect(status).toBe(400)
      expect(await getRole(workspaceId, guest.id)).toBeUndefined()
    })
  })

  describe("edge cases", () => {
    it("should never match an invite on the email of the person who opens it", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const token = await createInvite(workspaceId, cookie, "member")
      const payload = JSON.parse(Buffer.from(token.split(".")[0] ?? "", "base64url").toString())

      expect(Object.keys(payload).sort()).toEqual([
        "expiresAt",
        "id",
        "invitedById",
        "role",
        "workspaceId",
      ])
    })

    it("should keep an existing member's role and leave the link unused", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const token = await createInvite(workspaceId, cookie, "member")
      const admin = await addUser(workspaceId, "admin")
      const guest = await createUser()

      await testApp.call("members/acceptInvite", { token }, admin.cookie)
      const accepted = await testApp.call("members/acceptInvite", { token }, guest.cookie)

      expect(await getRole(workspaceId, admin.id)).toBe("admin")
      expect(accepted.status).toBe(200)
    })

    it("should let only one of two people use an invite at the same moment", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const token = await createInvite(workspaceId, cookie, "member")
      const first = await createUser()
      const second = await createUser()

      const results = await Promise.all([
        testApp.call("members/acceptInvite", { token }, first.cookie),
        testApp.call("members/acceptInvite", { token }, second.cookie),
      ])

      expect(
        results.map(({ status }) => status).toSorted((first, second) => first - second),
      ).toEqual([200, 400])
    })

    it("should keep one owner when two owners demote each other at once", async () => {
      const { cookie, workspaceId, ownerId } = await createWorkspace()
      const other = await addUser(workspaceId, "owner")

      const results = await Promise.all([
        testApp.call(
          "members/updateRole",
          { workspaceId, userId: other.id, role: "member" },
          cookie,
        ),
        testApp.call(
          "members/updateRole",
          { workspaceId, userId: ownerId, role: "member" },
          other.cookie,
        ),
      ])
      const owners = await testApp.db.membership.count({ where: { workspaceId, role: "owner" } })

      expect(owners).toBe(1)
      expect(
        results.map(({ status }) => status).toSorted((first, second) => first - second),
      ).toEqual([200, 403])
    })

    it("should keep one owner when two owners leave at once", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const other = await addUser(workspaceId, "owner")

      await Promise.all([
        testApp.call("members/leave", { workspaceId }, cookie),
        testApp.call("members/leave", { workspaceId }, other.cookie),
      ])
      const owners = await testApp.db.membership.count({ where: { workspaceId, role: "owner" } })

      expect(owners).toBe(1)
    })

    it("should make a removal wait for a key that is being created, then revoke it", async () => {
      const { cookie, workspaceId } = await createWorkspace()
      const admin = await addUser(workspaceId, "admin")

      // Hold the grant open until the removal is waiting on its membership lock.
      const { removal } = await testApp.db.$transaction(async transaction => {
        const { id: credentialId } = await transaction.credential.create({
          data: {
            ownerId: admin.id,
            name: "Deploy script",
            apiKey: { create: { hashedKey: crypto.randomUUID(), prefix: "slype_test00" } },
          },
        })
        await addWorkspaceGrant(transaction, {
          credentialId,
          userId: admin.id,
          workspaceId,
          domainId: null,
          scopes: ["links:read"],
        })

        const removal = testApp.call("members/remove", { workspaceId, userId: admin.id }, cookie)
        await waitForBlockedQuery()

        return { removal }
      })

      const { status } = await removal

      expect(status).toBe(200)
      expect(await testApp.db.workspaceGrant.count({ where: { workspaceId } })).toBe(0)
    })

    it("should refuse a key whose creator is being removed", async () => {
      const { workspaceId } = await createWorkspace()
      const admin = await addUser(workspaceId, "admin")

      // Hold the deletion open until the grant is waiting on the membership lock.
      const { creation } = await testApp.db.$transaction(async transaction => {
        await transaction.membership.delete({
          where: { workspaceId_userId: { workspaceId, userId: admin.id } },
        })

        const creation = testApp.call(
          "apiKeys/create",
          {
            name: "Deploy script",
            grants: [{ workspaceId, scopes: ["links:read"], domainId: null }],
          },
          admin.cookie,
        )
        await waitForBlockedQuery()

        return { creation }
      })

      const { status } = await creation

      expect(status).toBe(403)
      expect(await testApp.db.workspaceGrant.count({ where: { workspaceId } })).toBe(0)
      expect(await testApp.db.credential.count({ where: { ownerId: admin.id } })).toBe(0)
    })
  })
})
