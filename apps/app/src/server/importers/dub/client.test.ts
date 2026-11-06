import { describe, expect, it } from "bun:test"
import {
  createDubClient,
  DubApiError,
  parseDubApiKeys,
  type DubFetch,
  type DubRequestInit,
} from "~/server/importers/dub/client"
import { createDubLink, createFakeDub } from "~/server/importers/dub/test-dub"

function createLinks(count: number) {
  return Array.from({ length: count }, (_, index) =>
    createDubLink({ domain: "go.acme.com", key: `launch-${index}` }),
  )
}

/** Answers the link count with a fixed number, and passes every other request through. */
function withLinkCount(fetch: DubFetch, count: number) {
  return async (url: string, init: DubRequestInit) => {
    return url.includes("/links/count") ? Response.json(count) : fetch(url, init)
  }
}

function createClient(fetch: DubFetch, wait: (delay: number) => Promise<unknown> = async () => {}) {
  return createDubClient({ apiKey: "dub_test", fetch, wait })
}

describe("parseDubApiKeys", () => {
  it("should accept printable keys and trim them", () => {
    expect(parseDubApiKeys(["dub_first", " dub_second\n"])).toEqual(["dub_first", "dub_second"])
  })

  it.each([
    ["a newline", "dub_se\ncret"],
    ["a carriage return", "dub_se\r\ncret"],
    ["a NUL", "dub_se\0cret"],
    ["a space", "dub_se cret"],
    ["non-Latin text", "dub_sekret\u0416"],
  ])("should refuse %s without quoting the key", (_name, key) => {
    let message = ""

    try {
      parseDubApiKeys(["dub_fine", key])
    } catch (error) {
      message = String(error)
    }

    expect(message).toContain("Key 2 in DUB_API_KEYS")
    expect(message).not.toContain("dub_se")
  })
})

describe("createDubClient", () => {
  describe("happy paths", () => {
    it("should read the workspace, domains, tags and links", async () => {
      const dub = createFakeDub()

      dub.workspaces.set("dub_test", {
        name: "Acme",
        slug: "acme",
        domains: [{ slug: "go.acme.com" }],
        tags: ["launch"],
        links: createLinks(1),
      })

      const snapshot = await createClient(dub.fetch).getSnapshot()

      expect(snapshot.workspace).toEqual({ id: "ws_acme", name: "Acme", slug: "acme" })
      expect(snapshot.domains).toMatchObject([{ slug: "go.acme.com" }])
      expect(snapshot.tags).toEqual([{ name: "launch" }])
      expect(snapshot.links).toHaveLength(1)
    })

    it("should read every page of a workspace with more than one", async () => {
      const dub = createFakeDub()

      dub.workspaces.set("dub_test", { links: createLinks(228) })

      const { links } = await createClient(dub.fetch).getSnapshot()

      expect(links).toHaveLength(228)
    })

    it("should include archived links and archived domains", async () => {
      const dub = createFakeDub()

      dub.workspaces.set("dub_test", {
        domains: [{ slug: "old.acme.com", archived: true }],
        links: [createDubLink({ domain: "old.acme.com", key: "retired", archived: true })],
      })

      const snapshot = await createClient(dub.fetch).getSnapshot()

      expect(snapshot.domains).toMatchObject([{ slug: "old.acme.com" }])
      expect(snapshot.links).toMatchObject([{ key: "retired" }])
    })

    it("should send only GET requests, each with the key", async () => {
      const dub = createFakeDub()

      dub.workspaces.set("dub_test", { links: createLinks(150) })

      await createClient(dub.fetch).getSnapshot()

      expect(dub.requests.length).toBeGreaterThan(0)
      expect(new Set(dub.requests.map(request => request.method))).toEqual(new Set(["GET"]))
      expect(new Set(dub.requests.map(request => request.authorization))).toEqual(
        new Set(["Bearer dub_test"]),
      )
    })

    it("should only call the Dub API host", async () => {
      const dub = createFakeDub()

      dub.workspaces.set("dub_test", { links: createLinks(1) })

      await createClient(dub.fetch).getSnapshot()

      const hosts = dub.requests.map(request => new URL(request.url).host)

      expect(new Set(hosts)).toEqual(new Set(["api.dub.co"]))
    })
  })

  describe("sad paths", () => {
    it("should throw with the status when Dub refuses the key", async () => {
      const dub = createFakeDub()

      const error = await createClient(dub.fetch)
        .getSnapshot()
        .catch(caught => caught)

      expect(error).toBeInstanceOf(DubApiError)
      expect(error.status).toBe(401)
    })

    it("should keep the key out of error messages", async () => {
      const dub = createFakeDub()

      const error = await createClient(dub.fetch)
        .getSnapshot()
        .catch(caught => caught)

      expect(error.message).not.toContain("dub_test")
    })

    it("should throw when the link count disagrees with the links it read", async () => {
      const dub = createFakeDub()

      dub.workspaces.set("dub_test", { links: createLinks(3) })

      expect(createClient(withLinkCount(dub.fetch, 5)).getSnapshot()).rejects.toThrow(
        "Dub listed 3 links but counts 5",
      )
    })

    it("should hide the original error when `fetch` fails", async () => {
      async function fetch(): Promise<Response> {
        throw new TypeError("Header 'Authorization' has invalid value: 'Bearer dub_test'")
      }

      const error = await createClient(fetch)
        .getSnapshot()
        .catch(caught => caught)

      expect(error).toBeInstanceOf(DubApiError)
      expect(error.status).toBeUndefined()
      expect(error.cause).toBeUndefined()
      expect(error.message).toBe("Could not reach Dub for /domains.")
    })

    it("should throw a clean error on a body that is not JSON", async () => {
      async function fetch() {
        return new Response("<html>Bad gateway</html>")
      }

      const error = await createClient(fetch)
        .getSnapshot()
        .catch(caught => caught)

      expect(error).toBeInstanceOf(DubApiError)
      expect(error.cause).toBeUndefined()
      expect(error.message).toBe("Dub sent an unreadable response for /domains.")
    })

    it("should give every request a timeout", async () => {
      const dub = createFakeDub()
      const signals: AbortSignal[] = []

      dub.workspaces.set("dub_test", {})

      async function fetch(url: string, init: DubRequestInit) {
        signals.push(init.signal)

        return dub.fetch(url, init)
      }

      await createClient(fetch).getSnapshot()

      expect(signals.length).toBeGreaterThan(0)
      expect(signals.every(signal => signal instanceof AbortSignal)).toBe(true)
    })

    it("should throw on a response it cannot read", async () => {
      async function fetch() {
        return Response.json({ unexpected: true })
      }

      expect(createClient(fetch).getSnapshot()).rejects.toThrow("unexpected response")
    })

    it("should stop retrying a rate limit that does not lift", async () => {
      let calls = 0

      async function fetch() {
        calls += 1

        return new Response(null, { status: 429, headers: { "retry-after": "1" } })
      }

      expect(createClient(fetch).getSnapshot()).rejects.toThrow("Dub answered 429")
      await Bun.sleep(0)

      expect(calls).toBe(4)
    })
  })

  describe("edge cases", () => {
    it("should wait out a rate limit given as a timestamp, then retry", async () => {
      const dub = createFakeDub()
      const delays: number[] = []
      let limited = false

      dub.workspaces.set("dub_test", {})

      async function fetch(url: string, init: DubRequestInit) {
        if (limited) {
          return dub.fetch(url, init)
        }

        limited = true

        return new Response(null, {
          status: 429,
          headers: { "retry-after": String(Date.now() + 2000) },
        })
      }
      const client = createClient(fetch, async (delay: number) => delays.push(delay))

      await client.getSnapshot()

      expect(delays).toHaveLength(1)
      expect(delays[0]).toBeGreaterThan(1000)
      expect(delays[0]).toBeLessThanOrEqual(2000)
    })

    it("should give up at once on a rate limit that lifts too far away", async () => {
      let calls = 0

      async function fetch() {
        calls += 1

        return new Response(null, {
          status: 429,
          headers: { "retry-after": String(Date.now() + 3_600_000) },
        })
      }

      await createClient(fetch)
        .getSnapshot()
        .catch(() => {})

      expect(calls).toBe(1)
    })

    it("should count a link that appears on two pages once", async () => {
      const dub = createFakeDub()
      const links = createLinks(100)

      dub.workspaces.set("dub_test", { links: [...links, ...links.slice(0, 1)] })

      const snapshot = await createClient(withLinkCount(dub.fetch, 100)).getSnapshot()

      expect(snapshot.links).toHaveLength(100)
    })

    it("should return no workspace when Dub has no link to name it", async () => {
      const dub = createFakeDub()

      dub.workspaces.set("dub_test", {})

      const snapshot = await createClient(dub.fetch).getSnapshot()

      expect(snapshot.workspace).toBeNull()
    })
  })
})
