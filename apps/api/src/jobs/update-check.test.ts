import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { createTestApp } from "../test-app"
import { createUpdateCheck } from "./update-check"

interface SentCheck {
  url: string
  headers: Record<string, string>
  body: unknown
}

describe.skipIf(skipWithoutPostgres)("createUpdateCheck", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let cookie: string
  let sent: SentCheck[]
  let answer: () => Response

  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({
      url,
      headers: Object.fromEntries(new Headers(init.headers)),
      body: JSON.parse(init.body as string),
    })
    return answer()
  }) as typeof globalThis.fetch

  function check() {
    return createUpdateCheck({ db: testApp.db, version: "0.1.1", fetch })()
  }

  async function readUpdate(sessionCookie = cookie) {
    return testApp.call("instance/update", undefined, sessionCookie)
  }

  beforeAll(async () => {
    testApp = await createTestApp({ version: "0.1.1" })
    ;({ cookie } = await testApp.createOwner())
  }, 60_000)

  beforeEach(async () => {
    sent = []
    answer = () => Response.json({ latestVersion: "0.2.0" })
    await testApp.db.instance.deleteMany()
  })

  afterAll(async () => {
    await testApp?.drop()
  })

  describe("success", () => {
    it("should send only the install id and the running version", async () => {
      await check()
      const instance = await testApp.db.instance.findFirstOrThrow()

      expect(sent).toEqual([
        {
          url: "https://slype.io/api/update-check",
          headers: { "content-type": "application/json" },
          body: { installId: instance.id, version: "0.1.1" },
        },
      ])
    })

    it("should show signed-in users the newer release", async () => {
      await check()

      expect(await readUpdate()).toEqual({
        status: 200,
        body: {
          version: "0.2.0",
          releaseUrl: "https://github.com/slypeio/slype/releases/tag/v0.2.0",
        },
      })
    })

    it.each(["0.1.1", "0.1.0"])(
      "should show nothing when the newest release is %s",
      async latest => {
        answer = () => Response.json({ latestVersion: latest })
        await check()

        expect((await readUpdate()).body).toBeNull()
      },
    )

    it("should compare each part of the version as a number", async () => {
      answer = () => Response.json({ latestVersion: "0.10.0" })
      await check()

      expect((await readUpdate()).body).toMatchObject({ version: "0.10.0" })
    })

    it("should keep the install id and ask at most once a week", async () => {
      await check()
      await check()
      const instance = await testApp.db.instance.findFirstOrThrow()

      expect(sent).toHaveLength(1)

      await testApp.db.instance.update({
        where: { id: instance.id },
        data: { checkedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) },
      })
      await check()

      expect(sent.map(({ body }) => body)).toEqual([
        { installId: instance.id, version: "0.1.1" },
        { installId: instance.id, version: "0.1.1" },
      ])
    })
  })

  describe("failure", () => {
    it("should warn once and ask again on the next run when slype.io fails", async () => {
      const warn = spyOn(console, "warn").mockImplementation(() => {})
      answer = () => new Response("Bad gateway", { status: 502 })

      await check()
      answer = () => Response.json({ latestVersion: "0.2.0" })
      await check()

      expect(warn.mock.calls).toEqual([["The update check failed: slype.io answered 502"]])
      expect(sent).toHaveLength(2)
      warn.mockRestore()
    })

    it("should refuse a signed-out caller", async () => {
      await check()

      expect((await readUpdate("")).status).toBe(401)
    })
  })
})
