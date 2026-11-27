import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createTestApp } from "../test-app"

const PASSWORD = "correct-horse-battery"
const PROXY = "192.0.2.10"
const TRAEFIK = "10.0.1.5"
const CLOUDFLARE_EDGE = "162.158.1.1"

// `better-auth` allows 3 sign-in attempts per IP in 10 seconds. Its store is shared by the whole
// process, so every test uses its own addresses.
describe.skipIf(skipWithoutPostgres)("sign-in rate limiting", () => {
  let direct: Awaited<ReturnType<typeof createTestApp>>
  let proxied: Awaited<ReturnType<typeof createTestApp>>
  let cloudflare: Awaited<ReturnType<typeof createTestApp>>

  /** Sends `count` wrong passwords, with the headers for each attempt from `getHeaders`. */
  async function failSignIn(
    testApp: typeof direct,
    peer: string,
    count: number,
    getHeaders: (attempt: number) => Record<string, string> = () => ({}),
  ) {
    const statuses: number[] = []

    for (let attempt = 0; attempt < count; attempt += 1) {
      const response = await testApp.signInFrom(peer, {
        email: "victim@acme.com",
        password: "not-the-password",
        headers: getHeaders(attempt),
      })

      statuses.push(response.status)
    }

    return statuses
  }

  beforeAll(async () => {
    direct = await createTestApp({ rateLimitEnabled: true })
    proxied = await createTestApp({ rateLimitEnabled: true, trustedProxies: [PROXY] })
    cloudflare = await createTestApp({
      rateLimitEnabled: true,
      trustedProxies: ["cloudflare", "10.0.1.0/24"],
    })

    await direct.signUp("victim@acme.com")
    await proxied.signUp("victim@acme.com")
    await cloudflare.signUp("victim@acme.com")
  }, 60_000)

  afterAll(async () => {
    await direct?.drop()
    await proxied?.drop()
    await cloudflare?.drop()
  })

  describe("without a trusted proxy", () => {
    it("should limit one peer that rotates x-forwarded-for", async () => {
      const statuses = await failSignIn(direct, "198.51.100.1", 8, attempt => ({
        "x-forwarded-for": `203.0.113.${attempt + 1}`,
      }))

      expect(statuses).toEqual([401, 401, 401, 429, 429, 429, 429, 429])
    })

    it("should limit a peer through a real server", async () => {
      const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: direct.serverFetch })
      const statuses: number[] = []

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const response = await fetch(new URL("/api/auth/sign-in/email", server.url), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:6773",
            "x-forwarded-for": `203.0.113.${attempt + 1}`,
          },
          body: JSON.stringify({ email: "victim@acme.com", password: "not-the-password" }),
        })

        statuses.push(response.status)
      }

      await server.stop(true)

      expect(statuses).toEqual([401, 401, 401, 429, 429])
    })

    it("should not let peers with no header share a bucket", async () => {
      const attacker = await failSignIn(direct, "198.51.100.2", 4)

      const victim = await direct.signInFrom("198.51.100.3", {
        email: "victim@acme.com",
        password: PASSWORD,
      })

      expect(attacker).toEqual([401, 401, 401, 429])
      expect(victim.status).toBe(200)
    })

    it("should not let a header with two entries reach a shared bucket", async () => {
      const headers = { "x-forwarded-for": "203.0.113.1, 203.0.113.2" }
      const attacker = await failSignIn(direct, "198.51.100.4", 4, () => headers)

      const victim = await direct.signInFrom("198.51.100.5", {
        email: "victim@acme.com",
        password: PASSWORD,
        headers,
      })

      expect(attacker).toEqual([401, 401, 401, 429])
      expect(victim.status).toBe(200)
    })
  })

  describe("with a trusted proxy", () => {
    it("should limit each client behind the proxy on its own", async () => {
      const attacker = await failSignIn(proxied, PROXY, 4, () => ({
        "x-forwarded-for": "203.0.113.50",
      }))

      const victim = await proxied.signInFrom(PROXY, {
        email: "victim@acme.com",
        password: PASSWORD,
        headers: { "x-forwarded-for": "203.0.113.51" },
      })

      expect(attacker).toEqual([401, 401, 401, 429])
      expect(victim.status).toBe(200)
    })

    it("should ignore a forged entry that the proxy passed along", async () => {
      const statuses = await failSignIn(proxied, PROXY, 4, attempt => ({
        "x-forwarded-for": `198.18.0.${attempt + 1}, 203.0.113.60`,
      }))

      expect(statuses).toEqual([401, 401, 401, 429])
    })

    it("should limit a peer that skips the proxy and rotates the header", async () => {
      const statuses = await failSignIn(proxied, "198.51.100.6", 4, attempt => ({
        "x-forwarded-for": `203.0.113.${attempt + 70}`,
      }))

      expect(statuses).toEqual([401, 401, 401, 429])
    })
  })

  describe("behind Cloudflare and a trusted proxy", () => {
    it("should limit each visitor that Cloudflare names on its own", async () => {
      const attacker = await failSignIn(cloudflare, TRAEFIK, 4, () => ({
        "x-forwarded-for": CLOUDFLARE_EDGE,
        "cf-connecting-ip": "203.0.113.80",
      }))

      const victim = await cloudflare.signInFrom(TRAEFIK, {
        email: "victim@acme.com",
        password: PASSWORD,
        headers: { "x-forwarded-for": CLOUDFLARE_EDGE, "cf-connecting-ip": "203.0.113.81" },
      })

      expect(attacker).toEqual([401, 401, 401, 429])
      expect(victim.status).toBe(200)
    })

    it("should ignore a spoofed cf-connecting-ip from a client that skips Cloudflare", async () => {
      const statuses = await failSignIn(cloudflare, TRAEFIK, 4, attempt => ({
        "x-forwarded-for": "198.51.100.8",
        "cf-connecting-ip": `203.0.113.${attempt + 90}`,
      }))

      expect(statuses).toEqual([401, 401, 401, 429])
    })

    it("should ignore a spoofed cf-connecting-ip from a peer outside Cloudflare", async () => {
      const statuses = await failSignIn(cloudflare, "198.51.100.9", 4, attempt => ({
        "x-forwarded-for": CLOUDFLARE_EDGE,
        "cf-connecting-ip": `203.0.113.${attempt + 100}`,
      }))

      expect(statuses).toEqual([401, 401, 401, 429])
    })
  })

  describe("storage", () => {
    it("should keep the peer address out of the database", async () => {
      const peer = "198.51.100.7"

      const response = await direct.signInFrom(peer, {
        email: "victim@acme.com",
        password: PASSWORD,
      })
      const sessions = await direct.db.session.findMany()

      expect(response.status).toBe(200)
      expect(sessions.map(session => session.ipAddress).every(ip => ip === null)).toBe(true)
      expect(JSON.stringify(sessions)).not.toContain(peer)
    })
  })
})
