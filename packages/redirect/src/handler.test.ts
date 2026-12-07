import { afterEach, beforeEach, describe, expect, it, mock, type Mock, spyOn } from "bun:test"
import { createRedirectHandler, findRequestHostname } from "./handler"
import type { ClickEvent, ClickStorage, LinkLookup, RedirectDomain, RedirectLink } from "./types"

const domain: RedirectDomain = {
  id: "domain-1",
  hostname: "go.acme.com",
  verificationStatus: "verified",
  rootUrl: "https://acme.com/",
  notFoundUrl: null,
}

const links: Record<string, RedirectLink> = {
  launch: { id: "link-1", destination: "https://acme.com/launch", status: "active" },
  "docs/api": { id: "link-2", destination: "https://acme.com/api", status: "active" },
  café: { id: "link-3", destination: "https://acme.com/cafe", status: "active" },
  broken: { id: "link-4", destination: "not a url", status: "active" },
  unicode: { id: "link-5", destination: "https://acme.com/żółw", status: "active" },
}

const linkLookup: LinkLookup = {
  findDomain: hostname => Promise.resolve(hostname === domain.hostname ? domain : null),
  findLink: (_, slug) => Promise.resolve(links[slug] ?? null),
}

function createRecordingStorage() {
  const clicks: ClickEvent[] = []
  const clickStorage: ClickStorage = {
    record: click => {
      clicks.push(click)
    },
  }

  return { clicks, clickStorage }
}

async function runRequest(url: string, init?: RequestInit) {
  const { clicks, clickStorage } = createRecordingStorage()
  const handleRedirect = createRedirectHandler({ linkLookup, clickStorage })
  const tasks: Promise<unknown>[] = []

  const response = await handleRedirect(new Request(url, init), task => {
    tasks.push(task)
  })

  await Promise.all(tasks)

  return { response, clicks }
}

describe("createRedirectHandler", () => {
  let consoleError: Mock<typeof console.error>

  beforeEach(() => {
    consoleError = spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    consoleError.mockRestore()
  })

  describe("clicks", () => {
    it("should call the storage only after the response is ready", async () => {
      const { clicks, clickStorage } = createRecordingStorage()
      const handleRedirect = createRedirectHandler({ linkLookup, clickStorage })

      const tasks: Promise<unknown>[] = []
      const response = await handleRedirect(new Request("https://go.acme.com/launch"), task => {
        tasks.push(task)
      })
      const clicksAtResponse = clicks.length
      await Promise.all(tasks)

      expect(response.status).toBe(302)
      expect(clicksAtResponse).toBe(0)
      expect(clicks).toHaveLength(1)
    })

    it("should answer when the storage never finishes", async () => {
      const handleRedirect = createRedirectHandler({
        linkLookup,
        clickStorage: { record: () => new Promise(() => {}) },
      })

      const response = await handleRedirect(new Request("https://go.acme.com/launch"))

      expect(response.status).toBe(302)
    })

    it("should give the pending click to waitUntil", async () => {
      const { response, clicks } = await runRequest("https://go.acme.com/launch")

      expect(response.status).toBe(302)
      expect(clicks).toHaveLength(1)
    })

    it("should survive storage that throws", async () => {
      const handleRedirect = createRedirectHandler({
        linkLookup,
        clickStorage: {
          record: () => {
            throw new Error("Queue is full")
          },
        },
      })
      const tasks: Promise<unknown>[] = []

      const response = await handleRedirect(new Request("https://go.acme.com/launch"), task => {
        tasks.push(task)
      })

      expect(response.status).toBe(302)
      expect(await Promise.all(tasks)).toEqual([undefined])
    })

    it("should record no click for a HEAD request", async () => {
      const { response, clicks } = await runRequest("https://go.acme.com/launch", {
        method: "HEAD",
      })

      expect(response.status).toBe(302)
      expect(clicks).toEqual([])
    })

    it.each([
      ["Sec-Purpose", "prefetch"],
      ["Sec-Purpose", "prefetch;prerender"],
      ["Sec-Purpose", "Prefetch; anonymous-client-ip"],
      ["Purpose", "prefetch"],
    ])("should record no click for a %s: %s request", async (header, value) => {
      const { response, clicks } = await runRequest("https://go.acme.com/launch", {
        headers: { [header]: value },
      })

      expect(response.status).toBe(302)
      expect(clicks).toEqual([])
    })

    it("should record a click for a purpose other than prefetch", async () => {
      const { clicks } = await runRequest("https://go.acme.com/launch", {
        headers: { "Sec-Purpose": "preview" },
      })

      expect(clicks).toHaveLength(1)
    })

    it("should fill the click from the request headers", async () => {
      const { clicks } = await runRequest("https://go.acme.com/launch", {
        headers: {
          Referer: "https://news.example.org/post",
          "User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
        },
      })

      expect(clicks).toMatchObject([
        {
          device: "desktop",
          browser: "Firefox",
          referrer: "https://news.example.org/post",
          isBot: false,
        },
      ])
    })

    it("should cut a long referrer to 2048 characters", async () => {
      const { clicks } = await runRequest("https://go.acme.com/launch", {
        headers: { Referer: `https://news.example.org/${"a".repeat(14_000)}` },
      })

      expect(clicks[0]?.referrer).toHaveLength(2048)
      expect(clicks[0]?.referrer).toStartWith("https://news.example.org/aaa")
    })

    it("should keep a referrer at the length limit whole", async () => {
      const referrer = `https://news.example.org/${"a".repeat(2023)}`

      const { clicks } = await runRequest("https://go.acme.com/launch", {
        headers: { Referer: referrer },
      })

      expect(clicks[0]?.referrer).toBe(referrer)
    })

    it("should flag a click from a known bot", async () => {
      const { response, clicks } = await runRequest("https://go.acme.com/launch", {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" },
      })

      expect(response.status).toBe(302)
      expect(clicks).toMatchObject([{ isBot: true }])
    })

    it("should not parse the click until the response is ready", async () => {
      const findCountry = mock(() => "PL")
      const handleRedirect = createRedirectHandler({
        linkLookup,
        clickStorage: createRecordingStorage().clickStorage,
        countryLookup: { findCountry },
      })

      const tasks: Promise<unknown>[] = []
      await handleRedirect(new Request("https://go.acme.com/launch"), task => {
        tasks.push(task)
      })
      const callsAtResponse = findCountry.mock.calls.length
      await Promise.all(tasks)

      expect(callsAtResponse).toBe(0)
      expect(findCountry).toHaveBeenCalledTimes(1)
    })

    it("should store the country the lookup finds", async () => {
      const { clicks, clickStorage } = createRecordingStorage()
      const handleRedirect = createRedirectHandler({
        linkLookup,
        clickStorage,
        countryLookup: { findCountry: () => "PL" },
      })
      const tasks: Promise<unknown>[] = []

      await handleRedirect(new Request("https://go.acme.com/launch"), task => {
        tasks.push(task)
      })
      await Promise.all(tasks)

      expect(clicks).toMatchObject([{ country: "PL" }])
    })

    it("should leave the country empty with no lookup", async () => {
      const { clicks } = await runRequest("https://go.acme.com/launch")

      expect(clicks).toMatchObject([{ country: null }])
    })

    it("should keep the click and log no IP when the lookup throws", async () => {
      const { clicks, clickStorage } = createRecordingStorage()
      const handleRedirect = createRedirectHandler({
        linkLookup,
        clickStorage,
        countryLookup: {
          findCountry: () => {
            throw new Error("Bad address 203.0.113.7")
          },
        },
      })
      const tasks: Promise<unknown>[] = []

      await handleRedirect(new Request("https://go.acme.com/launch"), task => {
        tasks.push(task)
      })
      await Promise.all(tasks)

      expect(clicks).toMatchObject([{ country: null }])
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain("203.0.113.7")
    })

    it("should stamp the click with the time of the request", async () => {
      const { clicks, clickStorage } = createRecordingStorage()
      const handleRedirect = createRedirectHandler({ linkLookup, clickStorage })
      const before = Date.now()

      const tasks: Promise<unknown>[] = []
      await handleRedirect(new Request("https://go.acme.com/launch"), task => {
        tasks.push(task)
      })
      const after = Date.now()
      await Promise.all(tasks)

      expect(clicks[0]?.clickedAt.getTime()).toBeGreaterThanOrEqual(before)
      expect(clicks[0]?.clickedAt.getTime()).toBeLessThanOrEqual(after)
    })

    it("should give the click no IP address", async () => {
      const { clicks } = await runRequest("https://go.acme.com/launch", {
        headers: { "X-Forwarded-For": "203.0.113.7", "CF-Connecting-IP": "203.0.113.7" },
      })

      expect(JSON.stringify(clicks)).not.toContain("203.0.113.7")
    })
  })

  describe("sad paths", () => {
    it("should answer 503 when the lookup fails", async () => {
      const handleRedirect = createRedirectHandler({
        linkLookup: { ...linkLookup, findDomain: () => Promise.reject(new Error("Database down")) },
        clickStorage: createRecordingStorage().clickStorage,
      })

      const response = await handleRedirect(new Request("https://go.acme.com/launch"))

      expect(response.status).toBe(503)
    })

    it("should answer 405 for a POST", async () => {
      const { response, clicks } = await runRequest("https://go.acme.com/launch", {
        method: "POST",
      })

      expect(response.status).toBe(405)
      expect(response.headers.get("allow")).toBe("GET, HEAD")
      expect(clicks).toEqual([])
    })

    it("should treat a destination that is not a URL as a missing slug", async () => {
      const { response, clicks } = await runRequest("https://go.acme.com/broken")

      expect(response.status).toBe(404)
      expect(clicks).toEqual([])
    })
  })

  describe("edge cases", () => {
    it("should ignore the port in the request URL", async () => {
      const { response } = await runRequest("http://go.acme.com:8080/launch")

      expect(response.headers.get("location")).toBe("https://acme.com/launch")
    })

    it("should ignore a trailing slash on the slug", async () => {
      const { response } = await runRequest("https://go.acme.com/launch/")

      expect(response.headers.get("location")).toBe("https://acme.com/launch")
    })

    it("should ignore the query string when it finds the slug", async () => {
      const { response } = await runRequest("https://go.acme.com/launch?ref=newsletter")

      expect(response.headers.get("location")).toBe("https://acme.com/launch")
    })

    it("should match a slug that holds a slash", async () => {
      const { response } = await runRequest("https://go.acme.com/docs/api")

      expect(response.headers.get("location")).toBe("https://acme.com/api")
    })

    it("should decode a percent-encoded slug", async () => {
      const { response } = await runRequest("https://go.acme.com/caf%C3%A9")

      expect(response.headers.get("location")).toBe("https://acme.com/cafe")
    })

    it("should encode a destination with characters a header cannot hold", async () => {
      const { response } = await runRequest("https://go.acme.com/unicode")

      expect(response.headers.get("location")).toBe("https://acme.com/%C5%BC%C3%B3%C5%82w")
    })

    it("should answer 404 for a malformed percent sequence", async () => {
      const { response } = await runRequest("https://go.acme.com/%E0%A4%A")

      expect(response.status).toBe(404)
    })

    it("should not treat a double slash as the root path", async () => {
      const { response, clicks } = await runRequest("https://go.acme.com//")

      expect(response.status).toBe(404)
      expect(clicks).toEqual([])
    })

    it("should not treat an encoded slash as the root path", async () => {
      const { response, clicks } = await runRequest("https://go.acme.com/%2F")

      expect(response.status).toBe(404)
      expect(clicks).toEqual([])
    })

    it("should keep an encoded trailing slash in the slug", async () => {
      const { response, clicks } = await runRequest("https://go.acme.com/launch%2F")

      expect(response.status).toBe(404)
      expect(clicks).toEqual([])
    })

    it("should treat a slug over the length limit as missing with no lookup", async () => {
      const findLink = mock(() => Promise.resolve(null))
      const { clickStorage } = createRecordingStorage()
      const handleRedirect = createRedirectHandler({
        linkLookup: { ...linkLookup, findLink },
        clickStorage,
      })

      const response = await handleRedirect(new Request(`https://go.acme.com/${"a".repeat(2049)}`))

      expect(response.status).toBe(404)
      expect(findLink).not.toHaveBeenCalled()
    })

    it("should look up a slug at the length limit", async () => {
      const findLink = mock(() => Promise.resolve(null))
      const { clickStorage } = createRecordingStorage()
      const handleRedirect = createRedirectHandler({
        linkLookup: { ...linkLookup, findLink },
        clickStorage,
      })

      await handleRedirect(new Request(`https://go.acme.com/${"a".repeat(2048)}`))

      expect(findLink).toHaveBeenCalledTimes(1)
    })

    it("should answer 404 for an overlong hostname with no lookup", async () => {
      const findDomain = mock(() => Promise.resolve(null))
      const { clickStorage } = createRecordingStorage()
      const handleRedirect = createRedirectHandler({
        linkLookup: { ...linkLookup, findDomain },
        clickStorage,
      })

      const response = await handleRedirect(
        new Request(`https://${"a.".repeat(127)}example.com/launch`),
      )

      expect(response.status).toBe(404)
      expect(findDomain).not.toHaveBeenCalled()
    })

    it("should answer 404 for a NUL byte", async () => {
      const { response } = await runRequest("https://go.acme.com/launch%00")

      expect(response.status).toBe(404)
    })
  })
})

describe("findRequestHostname", () => {
  it("should drop the port", () => {
    expect(findRequestHostname(new Request("http://go.acme.com:8080/launch"))).toBe("go.acme.com")
  })

  it("should lowercase the hostname", () => {
    expect(findRequestHostname(new Request("https://GO.Acme.com/launch"))).toBe("go.acme.com")
  })

  it("should drop a trailing dot", () => {
    expect(findRequestHostname(new Request("https://go.acme.com./launch"))).toBe("go.acme.com")
  })
})
