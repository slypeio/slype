import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@wend/database/test-database"
import { createTestApp } from "~/server/test-app"

describe.skipIf(skipWithoutPostgres)("sign-in", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  describe("happy paths", () => {
    it("should sign up a first user with no email provider configured", async () => {
      const { response, cookie } = await testApp.signUp("first@acme.com")

      expect(response.status).toBe(200)
      expect(cookie).toContain("better-auth.session_token=")
    })

    it("should sign in with the password from sign-up", async () => {
      await testApp.signUp("returning@acme.com")

      const { response, cookie } = await testApp.signIn("returning@acme.com")

      expect(response.status).toBe(200)
      expect(cookie).toContain("better-auth.session_token=")
    })

    it("should generate UUIDv7 keys for users and sessions", async () => {
      await testApp.signUp("keys@acme.com")

      const session = await testApp.db.session.findFirstOrThrow({
        where: { user: { email: "keys@acme.com" } },
      })

      expect(session.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/)
      expect(session.userId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/)
    })
  })

  describe("sad paths", () => {
    it("should refuse a wrong password", async () => {
      await testApp.signUp("locked@acme.com")

      const { response } = await testApp.signIn("locked@acme.com", "not-the-password")

      expect(response.status).toBe(401)
    })

    it("should refuse a password below the minimum length", async () => {
      const { response } = await testApp.signUp("short@acme.com", { password: "short" })

      expect(response.status).toBe(400)
    })

    it("should refuse an email that already has an account", async () => {
      await testApp.signUp("taken@acme.com")

      const { response } = await testApp.signUp("taken@acme.com")

      expect(response.ok).toBe(false)
    })

    it("should refuse a request from another origin", async () => {
      const response = await testApp.postAuth(
        "/sign-in/email",
        { email: "first@acme.com", password: "correct-horse-battery" },
        { origin: "https://attacker.example", cookie: "better-auth.session_token=stolen" },
      )

      expect(response.status).toBe(403)
    })
  })

  describe("edge cases", () => {
    it("should never store the client IP on a session", async () => {
      await testApp.signUp("private@acme.com", { headers: { "x-forwarded-for": "203.0.113.7" } })

      const session = await testApp.db.session.findFirstOrThrow({
        where: { user: { email: "private@acme.com" } },
      })

      expect(session.ipAddress).toBeNull()
    })

    it("should end access at sign-out", async () => {
      const { cookie } = await testApp.signUp("leaving@acme.com")

      await testApp.postAuth("/sign-out", {}, { cookie })

      const { status } = await testApp.call("workspaces/list", undefined, cookie)

      expect(status).toBe(401)
    })
  })
})
