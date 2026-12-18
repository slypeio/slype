import { Database } from "bun:sqlite"
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test"
import {
  handleUpdateCheck,
  UPDATE_CHECK_PATH,
  type UpdateCheckEnv,
  UpdateChecks,
} from "~/lib/update-check"

const INSTALL_ID = "0b5e2a8c-6f43-4d1e-9a77-3c2d8e1f4b60"
const OTHER_INSTALL_ID = "9d1c7e42-58ab-4f0e-b3c6-71a2e5d09f18"

let database: Database
let env: UpdateCheckEnv
let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">>

/** GitHub's answer to `releases/latest`: a redirect to the newest release's tag. */
function redirectTo(tag: string) {
  return new Response(null, {
    status: 302,
    headers: { location: `https://github.com/slypeio/slype/releases/tag/${tag}` },
  })
}

function post(body: unknown) {
  return handleUpdateCheck(
    new Request(`https://slype.io${UPDATE_CHECK_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.7" },
      body: JSON.stringify(body),
    }),
    env,
  )
}

beforeEach(() => {
  // SQLite in memory, behind the part of a Durable Object's storage API the counter uses.
  database = new Database(":memory:")
  const counter = new UpdateChecks({
    storage: {
      // A Durable Object runs the statement when `exec` is called, not when its rows are read.
      sql: {
        exec: (query, ...bindings) => {
          const rows = database.query(query).all(...bindings)
          return { toArray: () => rows }
        },
      },
    },
  })
  env = { UPDATE_CHECKS: { idFromName: () => "installs", get: () => counter } }
  fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(redirectTo("v0.2.0"))
})

afterEach(() => {
  fetchSpy.mockRestore()
  database.close()
})

describe("handleUpdateCheck", () => {
  describe("success", () => {
    it("should answer with the newest release", async () => {
      const response = await post({ installId: INSTALL_ID, version: "0.1.1" })

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ latestVersion: "0.2.0" })
    })

    it("should count each install once and keep the version it last reported", async () => {
      await post({ installId: INSTALL_ID, version: "0.1.0" })
      await post({ installId: OTHER_INSTALL_ID, version: "0.1.1" })
      await post({ installId: INSTALL_ID.toUpperCase(), version: "0.1.1" })

      expect(database.query("SELECT id, version FROM install ORDER BY id").all()).toEqual([
        { id: INSTALL_ID, version: "0.1.1" },
        { id: OTHER_INSTALL_ID, version: "0.1.1" },
      ])
    })

    it("should store only the install id, its version and the days it was seen", async () => {
      await post({ installId: INSTALL_ID, version: "0.1.1", hostname: "links.example.com" })

      expect(database.query("SELECT * FROM install").all()).toEqual([
        {
          id: INSTALL_ID,
          version: "0.1.1",
          first_seen: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
          last_seen: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        },
      ])
    })

    it("should ask GitHub at most once an hour", async () => {
      await post({ installId: INSTALL_ID, version: "0.1.1" })
      await post({ installId: OTHER_INSTALL_ID, version: "0.1.1" })

      expect(fetchSpy).toHaveBeenCalledTimes(1)
    })
  })

  describe("failure", () => {
    it.each([
      ["no install id", { version: "0.1.1" }],
      ["an install id that is not a UUID", { installId: "my-server", version: "0.1.1" }],
      ["a version that is not a release", { installId: INSTALL_ID, version: "main" }],
    ])("should refuse a check with %s and count nothing", async (_, body) => {
      const response = await post(body)

      expect(response.status).toBe(400)
      expect(database.query("SELECT count(*) AS installs FROM install").get()).toEqual({
        installs: 0,
      })
    })

    it("should still count the install when GitHub fails", async () => {
      fetchSpy.mockRejectedValue(new Error("GitHub is down"))

      const response = await post({ installId: INSTALL_ID, version: "0.1.1" })

      expect(await response.json()).toEqual({ latestVersion: null })
      expect(database.query("SELECT id FROM install").all()).toEqual([{ id: INSTALL_ID }])
    })
  })
})
