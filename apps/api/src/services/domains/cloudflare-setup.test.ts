import { beforeEach, describe, expect, it } from "bun:test"
import { CloudflareApiError, createCloudflareDomainSetup } from "./cloudflare-setup"

const ZONE_ID = "zone-1"
const TOKEN = "test-token-never-real"
const HOSTNAMES_PATH = `/client/v4/zones/${ZONE_ID}/custom_hostnames`

interface FakeHostname {
  id: string
  hostname: string
  status: string
  verification_errors?: string[]
  ssl: { status: string; validation_errors?: { message: string }[] }
}

interface FakeRequest {
  method: string
  path: string
  search: string
  body: unknown
  authorization: string | null
}

/** A Cloudflare custom hostnames API held in memory, which records every request it answers. */
function createFakeCloudflare() {
  const hostnames = new Map<string, FakeHostname>()
  const requests: FakeRequest[] = []
  const state: { failure?: "network" | "error" | "html"; sequence: number } = { sequence: 0 }

  function reply(
    status: number,
    result: unknown,
    errors: { code: number; message: string }[] = [],
    resultInfo?: { page: number; total_pages: number },
  ) {
    return Response.json(
      { success: errors.length === 0, errors, messages: [], result, result_info: resultInfo },
      { status },
    )
  }

  async function fetch(url: string, init: RequestInit) {
    const { pathname, searchParams, search } = new URL(url)
    const method = init.method ?? "GET"
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined
    const authorization = new Headers(init.headers).get("Authorization")

    requests.push({ method, path: pathname, search, body, authorization })

    if (state.failure === "network") {
      throw new TypeError(`fetch failed for ${url} with Authorization: Bearer ${TOKEN}`)
    }

    if (state.failure === "html") {
      return new Response("<html>Bad gateway</html>", { status: 502 })
    }

    if (state.failure === "error") {
      return reply(403, null, [{ code: 10000, message: "Authentication error" }])
    }

    if (pathname === HOSTNAMES_PATH && method === "GET") {
      const filter = searchParams.get("hostname") ?? ""
      const matches = [...hostnames.values()].filter(entry => entry.hostname.includes(filter))
      const page = Number(searchParams.get("page") ?? 1)
      const perPage = Number(searchParams.get("per_page") ?? 20)
      const totalPages = Math.max(1, Math.ceil(matches.length / perPage))

      return reply(200, matches.slice((page - 1) * perPage, page * perPage), [], {
        page,
        total_pages: totalPages,
      })
    }

    if (pathname === HOSTNAMES_PATH && method === "POST") {
      const { hostname } = body as { hostname: string }

      const isTaken = [...hostnames.values()].some(
        entry => entry.hostname === hostname && entry.status !== "pending_deletion",
      )

      if (isTaken) {
        return reply(409, null, [{ code: 1406, message: "Duplicate custom hostname found." }])
      }

      state.sequence += 1
      const entry = {
        id: `ch-${state.sequence}`,
        hostname,
        status: "pending",
        ssl: { status: "initializing" },
      }
      hostnames.set(entry.id, entry)

      return reply(201, entry)
    }

    const id = pathname.slice(HOSTNAMES_PATH.length + 1)

    if (method === "DELETE" && hostnames.delete(id)) {
      return reply(200, { id })
    }

    return reply(404, null, [{ code: 1436, message: "Custom hostname not found." }])
  }

  return { fetch, hostnames, requests, state }
}

describe("createCloudflareDomainSetup", () => {
  let cloudflare: ReturnType<typeof createFakeCloudflare>
  let setup: ReturnType<typeof createCloudflareDomainSetup>

  function addHostname(entry: Omit<FakeHostname, "id">) {
    const id = `seeded-${cloudflare.hostnames.size + 1}`
    cloudflare.hostnames.set(id, { id, ...entry })

    return id
  }

  beforeEach(() => {
    cloudflare = createFakeCloudflare()
    setup = createCloudflareDomainSetup({
      apiToken: TOKEN,
      zoneId: ZONE_ID,
      cnameTarget: "cname.slype.link",
      fetch: cloudflare.fetch,
    })
  })

  describe("happy paths", () => {
    it("should create a custom hostname with HTTP certificate validation", async () => {
      await setup.addDomain("go.acme.com")

      const post = cloudflare.requests.find(({ method }) => method === "POST")

      expect(post?.path).toBe(HOSTNAMES_PATH)
      expect(post?.body).toEqual({ hostname: "go.acme.com", ssl: { method: "http", type: "dv" } })
      expect(post?.authorization).toBe(`Bearer ${TOKEN}`)
      expect([...cloudflare.hostnames.values()].map(({ hostname }) => hostname)).toEqual([
        "go.acme.com",
      ])
    })

    it("should delete the custom hostname of a removed domain", async () => {
      await setup.addDomain("go.acme.com")
      await setup.removeDomain("go.acme.com")

      expect(cloudflare.hostnames.size).toBe(0)
      expect(cloudflare.requests.at(-1)?.method).toBe("DELETE")
    })

    it("should report an active hostname with an active certificate as verified", async () => {
      addHostname({ hostname: "go.acme.com", status: "active", ssl: { status: "active" } })

      expect(await setup.findState("go.acme.com")).toEqual({ status: "verified", detail: null })
    })

    it("should give the CNAME record that points a hostname at the target", () => {
      expect(setup.findRoutingRecord("Go.Acme.com")).toEqual({
        type: "CNAME",
        name: "go.acme.com",
        value: "cname.slype.link",
      })
    })
  })

  describe("status mapping", () => {
    it("should report a new hostname as pending with both statuses", async () => {
      await setup.addDomain("go.acme.com")

      expect(await setup.findState("go.acme.com")).toEqual({
        status: "pending",
        detail: "Hostname pending, certificate initializing.",
      })
    })

    it("should stay pending while the certificate is not active yet", async () => {
      addHostname({
        hostname: "go.acme.com",
        status: "active",
        ssl: { status: "pending_validation" },
      })

      expect(await setup.findState("go.acme.com")).toEqual({
        status: "pending",
        detail: "Hostname active, certificate pending validation.",
      })
    })

    it("should prefer Cloudflare's hostname error as the reason", async () => {
      addHostname({
        hostname: "go.acme.com",
        status: "pending",
        verification_errors: ["custom hostname does not CNAME to this zone."],
        ssl: {
          status: "pending_validation",
          validation_errors: [{ message: "CAA blocks issuance" }],
        },
      })

      expect(await setup.findState("go.acme.com")).toEqual({
        status: "pending",
        detail: "custom hostname does not CNAME to this zone.",
      })
    })

    it("should fall back to the certificate's error", async () => {
      addHostname({
        hostname: "go.acme.com",
        status: "active",
        ssl: {
          status: "pending_validation",
          validation_errors: [{ message: "CAA blocks issuance" }],
        },
      })

      expect((await setup.findState("go.acme.com"))?.detail).toBe("CAA blocks issuance")
    })

    it("should report a blocked hostname as pending", async () => {
      addHostname({ hostname: "go.acme.com", status: "blocked", ssl: { status: "active" } })

      expect(await setup.findState("go.acme.com")).toEqual({
        status: "pending",
        detail: "Hostname blocked, certificate active.",
      })
    })

    it("should report a hostname Cloudflare does not have as missing", async () => {
      expect(await setup.findState("go.acme.com")).toEqual({ status: "missing", detail: null })
    })
  })

  describe("sad paths", () => {
    it("should throw a Cloudflare error without the token when the network fails", async () => {
      cloudflare.state.failure = "network"

      const error = await setup.addDomain("go.acme.com").catch((error: unknown) => error)

      expect(error).toBeInstanceOf(CloudflareApiError)
      expect(String(error)).not.toContain(TOKEN)
      expect((error as Error).cause).toBeUndefined()
    })

    it("should throw Cloudflare's reason when the API refuses", async () => {
      cloudflare.state.failure = "error"

      const error = await setup.findState("go.acme.com").catch((error: unknown) => error)

      expect(String(error)).toContain("Cloudflare answered 403: 10000 Authentication error")
    })

    it("should throw when Cloudflare answers with something other than its API format", async () => {
      cloudflare.state.failure = "html"

      const error = await setup.removeDomain("go.acme.com").catch((error: unknown) => error)

      expect(String(error)).toContain("Cloudflare answered 502 with no API response")
    })
  })

  describe("edge cases", () => {
    it("should not create a hostname twice", async () => {
      await setup.addDomain("go.acme.com")
      await setup.addDomain("go.acme.com")

      expect(cloudflare.hostnames.size).toBe(1)
      expect(cloudflare.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
    })

    it("should succeed when another check created the hostname first", async () => {
      const original = cloudflare.fetch
      let isFirstList = true

      // The first list misses the hostname, as if a parallel check created it a moment later.
      setup = createCloudflareDomainSetup({
        apiToken: TOKEN,
        zoneId: ZONE_ID,
        cnameTarget: "cname.slype.link",
        fetch: async (url, init) => {
          if (isFirstList && init.method === "GET") {
            isFirstList = false
            addHostname({
              hostname: "go.acme.com",
              status: "pending",
              ssl: { status: "initializing" },
            })

            return Response.json({ success: true, errors: [], result: [] })
          }

          return original(url, init)
        },
      })

      await setup.addDomain("go.acme.com")

      expect(cloudflare.hostnames.size).toBe(1)
    })

    it("should match only the exact hostname from Cloudflare's filter", async () => {
      addHostname({ hostname: "xgo.acme.com", status: "active", ssl: { status: "active" } })

      expect(await setup.findState("go.acme.com")).toEqual({ status: "missing", detail: null })

      await setup.removeDomain("go.acme.com")

      expect(cloudflare.hostnames.size).toBe(1)
    })

    it("should treat a hostname Cloudflare is deleting as missing", async () => {
      addHostname({
        hostname: "go.acme.com",
        status: "pending_deletion",
        ssl: { status: "active" },
      })

      expect(await setup.findState("go.acme.com")).toEqual({ status: "missing", detail: null })
    })

    it("should create a hostname again while the old one is being deleted", async () => {
      addHostname({
        hostname: "go.acme.com",
        status: "pending_deletion",
        ssl: { status: "active" },
      })

      await setup.addDomain("go.acme.com")

      expect(cloudflare.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
      expect(await setup.findState("go.acme.com")).toMatchObject({ status: "pending" })
    })

    it("should replace a deleted hostname that blocks a new one", async () => {
      const deletedId = addHostname({
        hostname: "go.acme.com",
        status: "deleted",
        ssl: { status: "pending_validation" },
      })

      await setup.addDomain("go.acme.com")

      expect(cloudflare.hostnames.has(deletedId)).toBe(false)
      expect(await setup.findState("go.acme.com")).toMatchObject({ status: "pending" })
    })

    it("should list every hostname across pages, without those being deleted", async () => {
      for (let index = 1; index <= 120; index += 1) {
        addHostname({
          hostname: `Go-${index}.acme.com`,
          status: "active",
          ssl: { status: "active" },
        })
      }

      addHostname({
        hostname: "old.acme.com",
        status: "pending_deletion",
        ssl: { status: "active" },
      })

      const hostnames = await setup.findHostnames()
      const pages = cloudflare.requests.filter(({ search }) => search.includes("page="))

      expect(hostnames).toHaveLength(120)
      expect(hostnames).toContain("go-120.acme.com")
      expect(hostnames).not.toContain("old.acme.com")
      expect(pages).toHaveLength(3)
    })

    it("should do nothing when it removes a hostname Cloudflare does not have", async () => {
      await setup.removeDomain("go.acme.com")

      expect(cloudflare.requests.map(({ method }) => method)).toEqual(["GET"])
    })
  })
})
