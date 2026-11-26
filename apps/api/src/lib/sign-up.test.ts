import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { DAY_MS } from "@underpin/utils"
import { createTestApp, TEST_AUTH_SECRET } from "../test-app"
import { createInviteToken } from "./invites"

type TestApp = Awaited<ReturnType<typeof createTestApp>>

async function readMessage(response: Response) {
  const { message } = (await response.json()) as { message?: string }

  return message
}

describe.skipIf(skipWithoutPostgres)("sign-up on an open instance", () => {
  let testApp: TestApp

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  it("should let anyone sign up after the first user", async () => {
    await testApp.signUp("first@acme.com")

    const { response } = await testApp.signUp("second@acme.com")

    expect(response.status).toBe(200)
  })

  it("should tell the dashboard that no invite is needed", async () => {
    const { body } = await testApp.call("instance/get")

    expect(body).toEqual({ inviteRequired: false, highseatSite: null })
  })
})

describe.skipIf(skipWithoutPostgres)("sign-up on an invite-only instance", () => {
  let testApp: TestApp
  let owner: { cookie: string; workspaceId: string; ownerId: string; email: string }
  let emptyInstance: Record<string, unknown>
  let sequence = 0

  // The owner is the instance's first user, so it signs up with no invite.
  beforeAll(async () => {
    testApp = await createTestApp({ signUpMode: "invite" })
    emptyInstance = (await testApp.call("instance/get")).body

    const { cookie, workspaceId } = await testApp.createOwner()
    const { user } = await testApp.db.membership.findFirstOrThrow({
      where: { workspaceId },
      include: { user: true },
    })
    owner = { cookie, workspaceId, ownerId: user.id, email: user.email }
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  function nextEmail() {
    sequence += 1

    return `guest-${sequence}@acme.com`
  }

  async function createInvite() {
    const { body } = await testApp.call<{ token: string }>(
      "members/createInvite",
      { workspaceId: owner.workspaceId, role: "member" },
      owner.cookie,
    )

    return body.token
  }

  describe("happy paths", () => {
    it("should let the first user sign up without an invite", async () => {
      const { body } = await testApp.call("instance/get")

      expect(owner.cookie).toContain("better-auth.session_token=")
      expect(emptyInstance).toEqual({ inviteRequired: false, highseatSite: null })
      expect(body).toEqual({ inviteRequired: true, highseatSite: null })
    })

    it("should accept a sign-up with a valid invite", async () => {
      const inviteToken = await createInvite()

      const { response, cookie } = await testApp.signUp(nextEmail(), { inviteToken })
      const accepted = await testApp.call("members/acceptInvite", { token: inviteToken }, cookie)

      expect(response.status).toBe(200)
      expect(accepted.status).toBe(200)
    })

    it("should still let existing users sign in", async () => {
      const { response } = await testApp.signIn(owner.email)

      expect(response.status).toBe(200)
    })
  })

  describe("sad paths", () => {
    it("should refuse a sign-up without an invite", async () => {
      const email = nextEmail()

      const { response } = await testApp.signUp(email)

      expect(response.status).toBe(403)
      expect(await readMessage(response)).toContain("by invite only")
      expect(await testApp.db.user.findUnique({ where: { email } })).toBeNull()
    })

    it("should refuse a forged invite", async () => {
      const inviteToken = createInviteToken("another-secret", {
        workspaceId: owner.workspaceId,
        invitedById: owner.ownerId,
        role: "member",
      })

      const { response } = await testApp.signUp(nextEmail(), { inviteToken })

      expect(response.status).toBe(403)
      expect(await readMessage(response)).toContain("not valid")
    })

    it("should refuse an expired invite", async () => {
      const invite = { workspaceId: owner.workspaceId, invitedById: owner.ownerId }
      const inviteToken = createInviteToken(
        TEST_AUTH_SECRET,
        { ...invite, role: "member" },
        Date.now() - 8 * DAY_MS,
      )

      const { response } = await testApp.signUp(nextEmail(), { inviteToken })

      expect(response.status).toBe(403)
      expect(await readMessage(response)).toContain("expired")
    })

    it("should refuse a suspended invite", async () => {
      const admin = await testApp.db.user.create({
        data: { name: "Admin", email: nextEmail() },
      })
      await testApp.db.membership.create({
        data: { workspaceId: owner.workspaceId, userId: admin.id, role: "admin" },
      })
      // An admin cannot grant owner, so this link stays suspended.
      const inviteToken = createInviteToken(TEST_AUTH_SECRET, {
        workspaceId: owner.workspaceId,
        invitedById: admin.id,
        role: "owner",
      })

      const { response } = await testApp.signUp(nextEmail(), { inviteToken })

      expect(response.status).toBe(403)
      expect(await readMessage(response)).toContain("suspended")
    })

    it("should refuse an invite someone already accepted", async () => {
      const inviteToken = await createInvite()
      const { cookie } = await testApp.signUp(nextEmail(), { inviteToken })
      await testApp.call("members/acceptInvite", { token: inviteToken }, cookie)

      const { response } = await testApp.signUp(nextEmail(), { inviteToken })

      expect(response.status).toBe(403)
      expect(await readMessage(response)).toContain("already used")
    })
  })

  describe("edge cases", () => {
    it("should create only one account per invite", async () => {
      const inviteToken = await createInvite()

      const first = await testApp.signUp(nextEmail(), { inviteToken })
      const second = await testApp.signUp(nextEmail(), { inviteToken })

      expect(first.response.status).toBe(200)
      expect(second.response.status).toBe(403)
    })

    it("should create one account when two sign-ups share an invite at once", async () => {
      const inviteToken = await createInvite()

      const emails = [nextEmail(), nextEmail()]

      const results = await Promise.all(emails.map(email => testApp.signUp(email, { inviteToken })))
      const accounts = await testApp.db.user.count({ where: { email: { in: emails } } })

      expect(results.map(({ response }) => response.status).sort((a, b) => a - b)).toEqual([
        200, 403,
      ])
      expect(accounts).toBe(1)
    })

    it("should ignore an invite token that is not a string", async () => {
      const response = await testApp.postAuth("/sign-up/email", {
        name: "Test User",
        email: nextEmail(),
        password: "correct-horse-battery",
        inviteToken: { id: "x" },
      })

      expect(response.status).toBe(403)
    })
  })
})
