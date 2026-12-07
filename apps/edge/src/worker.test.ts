import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test"
import type { RedirectDomain } from "@slype/redirect"
import { type ClickMessage, getDomainKey, getLinkKey, type KvLink } from "@slype/redirect/edge"
import { APP_URL, createTestWorker, EDGE_SECRET, waitFor } from "./test-worker"

const DOMAIN: RedirectDomain = {
  id: "0198f1d2-0000-7000-8000-000000000001",
  hostname: "go.acme.com",
  verificationStatus: "verified",
  rootUrl: "https://acme.com/",
  notFoundUrl: null,
}

const LINK: KvLink = {
  id: "0198f1d2-0000-7000-8000-000000000002",
  domainId: DOMAIN.id,
  destination: "https://acme.com/launch",
  status: "active",
}

/** The app the Worker falls back to. It holds what Postgres would, and records every request. */
function createFakeApp() {
  const state = {
    domains: new Map<string, RedirectDomain>(),
    links: new Map<string, KvLink>(),
    // The slug as stored, when it differs from the key's. The key matches in any case, as citext.
    storedSlugs: new Map<string, string>(),
    requests: [] as { path: string; authorization: string | null }[],
    clicks: [] as ClickMessage[],
    isDown: false,
  }

  async function handle(request: Request) {
    const url = new URL(request.url)

    state.requests.push({ path: url.pathname, authorization: request.headers.get("authorization") })

    if (state.isDown || url.origin !== APP_URL) {
      return new Response(null, { status: 503 })
    }

    if (url.pathname === "/api/edge/domain") {
      const domain = state.domains.get(url.searchParams.get("hostname") ?? "") ?? null
      return Response.json({ domain })
    }

    if (url.pathname === "/api/edge/link") {
      const key = `${url.searchParams.get("domainId")}/${url.searchParams.get("slug")?.toLowerCase()}`
      const link = state.links.get(key) ?? null
      const slug = link && (state.storedSlugs.get(key) ?? key.slice(key.indexOf("/") + 1))

      return Response.json({ link, slug })
    }

    if (url.pathname === "/api/edge/clicks") {
      const { clicks } = (await request.json()) as { clicks: ClickMessage[] }
      state.clicks.push(...clicks)
      return new Response(null, { status: 204 })
    }

    return new Response(null, { status: 404 })
  }

  return { state, handle }
}

describe("edge Worker", () => {
  const app = createFakeApp()
  let worker: Awaited<ReturnType<typeof createTestWorker>>

  beforeAll(async () => {
    worker = await createTestWorker({ app: request => app.handle(request) })
  }, 60_000)

  afterAll(async () => {
    await worker?.dispose()
  })

  beforeEach(async () => {
    app.state.isDown = false
    await drainClicks()

    app.state.domains.clear()
    app.state.links.clear()
    app.state.storedSlugs.clear()
    app.state.requests.length = 0
    app.state.clicks.length = 0

    for (const { name } of (await worker.kv.list()).keys) {
      await worker.kv.delete(name)
    }
  })

  /**
   * The queue delivers a click after its response, so a click from the previous test can still be
   * on its way. A marked click sent now arrives after it, so the state is clean once it does.
   */
  async function drainClicks() {
    const marker = `https://drain.example/${crypto.randomUUID()}`
    await seedKv(DOMAIN, { slug: "drain", value: LINK })

    await worker.visit("https://go.acme.com/drain", { headers: { referer: marker } })
    await waitFor(
      () => app.state.clicks.some(click => click.referrer === marker),
      "The marked click did not reach the app",
    )
  }

  async function seedKv(domain: RedirectDomain, link?: { slug: string; value: KvLink }) {
    await worker.kv.put(getDomainKey(domain.hostname), JSON.stringify(domain))

    if (link) {
      await worker.kv.put(await getLinkKey(domain.hostname, link.slug), JSON.stringify(link.value))
    }
  }

  /** Waits until the Worker has written a key, and returns its value. */
  async function waitForKey(key: string) {
    let value: string | null = null

    await waitFor(async () => {
      value = await worker.kv.get(key)
      return value !== null
    }, `The Worker did not write ${key} to KV`)

    return value as string | null
  }

  function getLookups() {
    return app.state.requests.filter(({ path }) => path !== "/api/edge/clicks")
  }

  describe("KV hits", () => {
    it("should answer 302 from KV without asking the app", async () => {
      await seedKv(DOMAIN, { slug: "launch", value: LINK })

      const response = await worker.visit("https://go.acme.com/Launch")

      expect(response.status).toBe(302)
      expect(response.headers.get("location")).toBe("https://acme.com/launch")
      expect(getLookups()).toEqual([])
    })

    it("should answer 410 for a blocked link and hide its destination", async () => {
      await seedKv(DOMAIN, { slug: "phishing", value: { ...LINK, status: "blocked" } })

      const response = await worker.visit("https://go.acme.com/phishing")

      expect(response.status).toBe(410)
      expect(response.headers.get("location")).toBeNull()
      expect(await response.text()).not.toContain("acme.com/launch")
    })

    it("should answer 404 for a domain that is still pending", async () => {
      await seedKv({ ...DOMAIN, verificationStatus: "pending" }, { slug: "launch", value: LINK })

      const response = await worker.visit("https://go.acme.com/launch")

      expect(response.status).toBe(404)
    })

    it("should send the root path to the root URL", async () => {
      await seedKv(DOMAIN)

      const response = await worker.visit("https://go.acme.com/")

      expect(response.status).toBe(302)
      expect(response.headers.get("location")).toBe("https://acme.com/")
    })
  })

  describe("KV misses", () => {
    it("should ask the app on a miss, then answer from KV", async () => {
      app.state.domains.set(DOMAIN.hostname, DOMAIN)
      app.state.links.set(`${DOMAIN.id}/launch`, LINK)

      const first = await worker.visit("https://go.acme.com/launch")
      // The answer reaches KV after the response, so the second visit waits for it.
      await waitForKey(await getLinkKey(DOMAIN.hostname, "launch"))
      const second = await worker.visit("https://go.acme.com/launch")

      expect(first.status).toBe(302)
      expect(second.headers.get("location")).toBe("https://acme.com/launch")
      expect(getLookups()).toEqual([
        { path: "/api/edge/domain", authorization: `Bearer ${EDGE_SECRET}` },
        { path: "/api/edge/link", authorization: `Bearer ${EDGE_SECRET}` },
      ])
    })

    it("should keep a miss in memory and write nothing to KV", async () => {
      const first = await worker.visit("https://unknown.example.com/launch")
      const second = await worker.visit("https://unknown.example.com/launch")

      expect(first.status).toBe(404)
      expect(second.status).toBe(404)
      expect(getLookups()).toMatchObject([{ path: "/api/edge/domain" }])
      expect((await worker.kv.list()).keys).toEqual([])
    })

    it("should not cache a link the app matched in another case", async () => {
      await seedKv(DOMAIN)
      app.state.links.set(`${DOMAIN.id}/żółw`, LINK)
      app.state.storedSlugs.set(`${DOMAIN.id}/żółw`, "Żółw")

      const response = await worker.visit("https://go.acme.com/%C5%BC%C3%B3%C5%82w")
      // The fill would run after the response, so a short wait gives it the chance to.
      await Bun.sleep(200)

      expect(response.status).toBe(302)
      expect(await worker.kv.get(await getLinkKey(DOMAIN.hostname, "żółw"))).toBeNull()
    })

    it("should ask the app again for a key left by an older domain", async () => {
      await seedKv(DOMAIN, {
        slug: "launch",
        value: { ...LINK, domainId: "0198f1d2-0000-7000-8000-000000000099" },
      })
      app.state.links.set(`${DOMAIN.id}/launch`, { ...LINK, destination: "https://acme.com/new" })

      const response = await worker.visit("https://go.acme.com/launch")

      expect(response.headers.get("location")).toBe("https://acme.com/new")
      expect(getLookups()).toMatchObject([{ path: "/api/edge/link" }])
    })

    it("should answer 404 for a missing slug on a domain with no 404 URL", async () => {
      await seedKv(DOMAIN)

      const response = await worker.visit("https://go.acme.com/nothing-here")

      expect(response.status).toBe(404)
    })

    it("should answer 503 when KV misses and the app is down", async () => {
      app.state.isDown = true

      const response = await worker.visit("https://go.acme.com/launch")

      expect(response.status).toBe(503)
    })
  })

  describe("certificates", () => {
    it("should pass a certificate check through to Cloudflare without a lookup", async () => {
      await worker.visit("https://go.acme.com/.well-known/acme-challenge/token")

      expect(app.state.requests).toEqual([
        { path: "/.well-known/acme-challenge/token", authorization: null },
      ])
    })
  })

  describe("clicks", () => {
    it("should send a click through the queue to the app", async () => {
      await seedKv(DOMAIN, { slug: "launch", value: LINK })

      await worker.visit("https://go.acme.com/launch", {
        headers: {
          "user-agent": "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
          referer: "https://news.example.org/post",
          "x-forwarded-for": "203.0.113.7",
        },
      })
      await waitFor(() => app.state.clicks.length === 1, "No click reached the app")

      const [click] = app.state.clicks

      expect(click).toEqual({
        id: expect.any(String),
        linkId: LINK.id,
        domainId: DOMAIN.id,
        clickedAt: expect.any(String),
        country: "PL",
        device: "desktop",
        browser: "Firefox",
        referrer: "https://news.example.org/post",
        isBot: false,
      })
      expect(JSON.stringify(click)).not.toContain("203.0.113.7")
    })

    it("should record no click for a HEAD request", async () => {
      await seedKv(DOMAIN, { slug: "launch", value: LINK })

      await worker.visit("https://go.acme.com/launch", { method: "HEAD" })
      await worker.visit("https://go.acme.com/")
      await waitFor(() => app.state.clicks.length === 1, "The root click did not reach the app")

      expect(app.state.clicks.map(click => click.linkId)).toEqual([null])
    })
  })
})
