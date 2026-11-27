import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test"
import dns, { type LookupAddress } from "node:dns"
import { skipWithoutPostgres } from "@slype/database/test-database"
import type { FaviconProvider } from "@underpin/favicon"
import { createTestApp } from "../test-app"
import { createFaviconService, ICON_TTL_MS, MISS_TTL_MS } from "./favicons"

// A registrable domain, so the lookup has no parent domain to fall back to.
const PRIVATE_HOST = "acme-intranet.com"
const resolvedHosts: string[] = []
const { lookup } = dns

// The test host resolves to loopback without a real DNS query. Every other name, such as the test
// database's, still goes to the system resolver.
void mock.module("node:dns", () => ({
  ...dns,
  lookup(hostname: string, ...rest: unknown[]) {
    if (hostname !== PRIVATE_HOST) {
      return Reflect.apply(lookup, dns, [hostname, ...rest])
    }

    const callback = rest.at(-1) as (error: null, addresses: LookupAddress[]) => void
    resolvedHosts.push(hostname)
    callback(null, [{ address: "127.0.0.1", family: 4 }])
  },
}))

const ICON = { body: Uint8Array.of(0, 0, 1, 0, 1, 0), contentType: "image/x-icon" }

/** A provider held in memory that records every host it is asked for. */
function createFakeProvider(find: FaviconProvider["find"] = async () => ICON) {
  const asked: string[] = []
  const provider: FaviconProvider = {
    name: "fake",
    find(hostname, signal) {
      asked.push(hostname)

      return find(hostname, signal)
    },
  }

  return { asked, provider }
}

describe("createFaviconService", () => {
  it("should ask for the icon of the normalized host", async () => {
    const { asked, provider } = createFakeProvider()

    const favicon = await createFaviconService({ provider }).findFavicon("Acme.com")

    expect(favicon).toEqual(ICON)
    expect(asked).toEqual(["acme.com"])
  })

  it.each([
    "localhost",
    "127.0.0.1",
    "[::1]",
    "2130706433",
    "0x7f.0.0.1",
    "acme.com:8080",
    "user@acme.com",
    "acme.com/path",
    "",
  ])("should ask nothing for the hostname %p", async hostname => {
    const { asked, provider } = createFakeProvider()

    expect(await createFaviconService({ provider }).findFavicon(hostname)).toBeNull()
    expect(asked).toEqual([])
  })

  it("should refuse a host that resolves to a private address with the default provider", async () => {
    resolvedHosts.length = 0

    expect(await createFaviconService().findFavicon(PRIVATE_HOST)).toBeNull()
    // The icon and the home page each resolve the host, and each is refused before it connects.
    expect(resolvedHosts).toEqual([PRIVATE_HOST, PRIVATE_HOST])
  })

  it("should give up at the deadline", async () => {
    const { provider } = createFakeProvider(() => new Promise(() => {}))

    const service = createFaviconService({ provider, timeout: 50 })

    expect(await service.findFavicon("acme.com")).toBeNull()
  })

  it("should cache an icon until it expires", async () => {
    let time = 0
    const { asked, provider } = createFakeProvider()
    const service = createFaviconService({ provider, now: () => time })

    await service.findFavicon("acme.com")
    time = ICON_TTL_MS - 1
    await service.findFavicon("acme.com")
    expect(asked).toHaveLength(1)

    time = ICON_TTL_MS
    await service.findFavicon("acme.com")
    expect(asked).toHaveLength(2)
  })

  it("should cache a miss for a shorter time", async () => {
    let time = 0
    const { asked, provider } = createFakeProvider(async () => null)
    const service = createFaviconService({ provider, now: () => time })

    await service.findFavicon("acme.com")
    await service.findFavicon("acme.com")
    expect(asked).toHaveLength(1)

    time = MISS_TTL_MS
    await service.findFavicon("acme.com")
    expect(asked).toHaveLength(2)
  })

  it("should cache a failure as a miss, so a site that is down is not asked on every view", async () => {
    let time = 0
    const { asked, provider } = createFakeProvider(async () => {
      throw new Error("connect ECONNREFUSED 93.184.216.34:443")
    })
    const service = createFaviconService({ provider, now: () => time })

    expect(await service.findFavicon("acme.com")).toBeNull()
    time = MISS_TTL_MS - 1
    await service.findFavicon("acme.com")
    expect(asked).toHaveLength(1)

    time = MISS_TTL_MS
    await service.findFavicon("acme.com")
    expect(asked).toHaveLength(2)
  })

  it("should share one load between requests for the same host", async () => {
    const { asked, provider } = createFakeProvider()
    const service = createFaviconService({ provider })

    await Promise.all([service.findFavicon("acme.com"), service.findFavicon("acme.com")])

    expect(asked).toHaveLength(1)
  })

  it("should answer busy instead of starting too many loads", async () => {
    const { provider } = createFakeProvider(() => new Promise(() => {}))
    const service = createFaviconService({ provider })

    for (let index = 0; index < 32; index += 1) {
      void service.findFavicon(`site-${index}.com`)
    }

    expect(await service.findFavicon("one-more.com")).toBe("busy")
  })

  it("should drop the oldest entries past the entry limit", async () => {
    const { asked, provider } = createFakeProvider()
    const service = createFaviconService({ provider })

    for (let index = 0; index <= 2000; index += 1) {
      await service.findFavicon(`site-${index}.com`)
    }

    await service.findFavicon("site-2000.com")
    expect(asked).toHaveLength(2001)

    await service.findFavicon("site-0.com")
    expect(asked).toHaveLength(2002)
  })
})

describe.skipIf(skipWithoutPostgres)("GET /api/favicon", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp()
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  it("should answer 401 without a session", async () => {
    const response = await testApp.app.request("/api/favicon?hostname=acme.com")

    expect(response.status).toBe(401)
    expect(response.headers.get("cache-control")).toBe("no-store")
  })

  it("should not accept an API key", async () => {
    const owner = await testApp.createOwner()
    const key = await testApp.createKey(owner)

    const response = await testApp.app.request("/api/favicon?hostname=acme.com", {
      headers: { authorization: `Bearer ${key}` },
    })

    expect(response.status).toBe(401)
  })

  it("should serve an icon that cannot run anything", async () => {
    const { cookie } = await testApp.createOwner()

    const response = await testApp.app.request("/api/favicon?hostname=acme.com", {
      headers: { cookie },
    })

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("image/x-icon")
    expect(response.headers.get("cache-control")).toBe("private, max-age=86400")
    expect(response.headers.get("x-content-type-options")).toBe("nosniff")
    expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox")
  })

  it("should answer 404 for a value that is no public hostname", async () => {
    const { cookie } = await testApp.createOwner()

    const response = await testApp.app.request("/api/favicon?hostname=127.0.0.1", {
      headers: { cookie },
    })

    expect(response.status).toBe(404)
  })

  it("should answer 404 with no hostname", async () => {
    const { cookie } = await testApp.createOwner()

    const response = await testApp.app.request("/api/favicon", { headers: { cookie } })

    expect(response.status).toBe(404)
  })
})
