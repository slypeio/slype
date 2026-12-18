import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { DAY_MS } from "@underpin/utils"
import { createTestApp } from "../test-app"
import { createUpdateCheck } from "./update-check"

interface SentCheck {
  url: string
  headers: Record<string, string>
  body: unknown
}

// 0.10.0 sorts before 0.9.1 as plain text, so these versions catch a comparison that is not numeric.
const RUNNING_VERSION = "0.9.1"

describe.skipIf(skipWithoutPostgres)("createUpdateCheck", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let cookie: string
  let sent: SentCheck[]
  let answer: () => Response
  let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">>
  let warnSpy: ReturnType<typeof spyOn<Console, "warn">>

  function check() {
    return createUpdateCheck({ db: testApp.db, version: RUNNING_VERSION })()
  }

  function readUpdate(sessionCookie = cookie) {
    return testApp.call("instance/update", undefined, sessionCookie)
  }

  /** Makes the stored check a week and a day old, so the next run asks again. */
  async function expireCheck() {
    await testApp.db.instance.updateMany({ data: { checkedAt: new Date(Date.now() - 8 * DAY_MS) } })
  }

  beforeAll(async () => {
    testApp = await createTestApp({ version: RUNNING_VERSION })
    ;({ cookie } = await testApp.createOwner())
  }, 60_000)

  beforeEach(async () => {
    sent = []
    answer = () => Response.json({ latestVersion: "0.10.0" })
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
      url: string,
      init: RequestInit,
    ) => {
      sent.push({
        url,
        headers: Object.fromEntries(new Headers(init.headers)),
        body: JSON.parse(init.body as string),
      })
      return answer()
    }) as typeof fetch)
    warnSpy = spyOn(console, "warn").mockImplementation(() => {})
    await testApp.db.instance.deleteMany()
  })

  afterEach(() => {
    fetchSpy.mockRestore()
    warnSpy.mockRestore()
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
          body: { installId: instance.id, version: RUNNING_VERSION },
        },
      ])
    })

    it("should show signed-in users the newer release", async () => {
      await check()

      expect(await readUpdate()).toEqual({
        status: 200,
        body: {
          version: "0.10.0",
          releaseUrl: "https://github.com/slypeio/slype/releases/tag/v0.10.0",
        },
      })
    })

    it.each(["0.9.1", "0.9.0"])(
      "should show nothing when the newest release is %s",
      async latest => {
        answer = () => Response.json({ latestVersion: latest })
        await check()

        expect((await readUpdate()).body).toBeNull()
      },
    )

    it("should keep the install id and ask at most once a week", async () => {
      await check()
      await check()
      await expireCheck()
      await check()
      const instance = await testApp.db.instance.findFirstOrThrow()

      expect(sent.map(({ body }) => body)).toEqual([
        { installId: instance.id, version: RUNNING_VERSION },
        { installId: instance.id, version: RUNNING_VERSION },
      ])
    })

    it("should keep the last known release when slype.io cannot name one", async () => {
      await check()
      await expireCheck()
      answer = () => Response.json({ latestVersion: null })
      await check()

      expect((await readUpdate()).body).toMatchObject({ version: "0.10.0" })
    })
  })

  describe("failure", () => {
    it("should warn once and ask again on the next run when slype.io fails", async () => {
      answer = () => new Response("Bad gateway", { status: 502 })
      await check()
      answer = () => Response.json({ latestVersion: "0.10.0" })
      await check()

      expect(warnSpy.mock.calls).toEqual([["The update check failed: slype.io answered 502"]])
      expect(sent).toHaveLength(2)
    })

    it("should refuse a signed-out caller", async () => {
      expect((await readUpdate("")).status).toBe(401)
    })
  })
})
