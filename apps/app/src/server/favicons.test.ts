import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { skipWithoutPostgres } from "@wend/database/test-database"
import {
  createFaviconService,
  type FaviconTransport,
  findImageType,
  ICON_TTL_MS,
  isPublicAddress,
  MISS_TTL_MS,
  networkTransport,
} from "~/server/favicons"
import { createTestApp } from "~/server/test-app"

const PUBLIC_ADDRESS = "93.184.216.34"
const OTHER_PUBLIC_ADDRESS = "93.184.216.35"
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3)
const ICO = Uint8Array.of(0, 0, 1, 0, 1, 0)

interface Sent {
  url: string
  address: string
}

interface FakeOptions {
  addresses?: Record<string, string[]> // Unlisted names resolve to `PUBLIC_ADDRESS`.
  respond?: (url: URL) => Response | Promise<Response>
}

/** A network held in memory that records every request it receives. */
function createFakeNetwork({ addresses = {}, respond }: FakeOptions = {}) {
  const sent: Sent[] = []
  const transport: FaviconTransport = {
    resolve: async hostname => addresses[hostname] ?? [PUBLIC_ADDRESS],
    request: async (url, address) => {
      sent.push({ url: url.href, address })

      return respond ? respond(url) : new Response(PNG)
    },
  }

  return { sent, transport }
}

function redirectTo(location: string, status = 302) {
  return new Response(null, { status, headers: { location } })
}

describe("isPublicAddress", () => {
  it("should allow public addresses", () => {
    expect(isPublicAddress("8.8.8.8")).toBe(true)
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true)
    expect(isPublicAddress("::ffff:8.8.8.8")).toBe(true)
  })

  it.each([
    ["this network", "0.0.0.0"],
    ["loopback", "127.0.0.1"],
    ["private 10/8", "10.0.0.1"],
    ["private 172.16/12", "172.31.255.255"],
    ["private 192.168/16", "192.168.1.1"],
    ["carrier-grade NAT", "100.64.0.1"],
    ["link-local", "169.254.169.254"],
    ["benchmarking", "198.18.0.1"],
    ["multicast", "224.0.0.1"],
    ["broadcast", "255.255.255.255"],
    ["IPv6 unspecified", "::"],
    ["IPv6 loopback", "::1"],
    ["IPv6 link-local", "fe80::1"],
    ["IPv6 unique local", "fd00::1"],
    ["IPv6 multicast", "ff02::1"],
    ["IPv4-mapped loopback", "::ffff:127.0.0.1"],
    ["IPv4-mapped link-local", "::ffff:169.254.169.254"],
    ["NAT64", "64:ff9b::a00:1"],
    ["local-use NAT64", "64:ff9b:1::7f00:1"],
    ["6to4", "2002:a00:1::"],
    ["not an address", "example.com"],
  ])("should refuse %s", (_name, address) => {
    expect(isPublicAddress(address)).toBe(false)
  })
})

describe("networkTransport", () => {
  it("should hand back a gzip body as sent, not inflated", async () => {
    const inflated = new Uint8Array(4 * 1024 * 1024)
    const compressed = Bun.gzipSync(inflated)
    const server = Bun.serve({
      port: 0,
      fetch: () => new Response(compressed, { headers: { "content-encoding": "gzip" } }),
    })

    try {
      const url = new URL(`http://bomb.test:${server.port}/favicon.ico`)
      const response = await networkTransport.request(url, "127.0.0.1", AbortSignal.timeout(2000))
      const body = new Uint8Array(await response.arrayBuffer())

      expect(body.byteLength).toBe(compressed.byteLength)
    } finally {
      await server.stop(true)
    }
  })
})

describe("findImageType", () => {
  it("should name raster images from their first bytes", () => {
    expect(findImageType(PNG)).toBe("image/png")
    expect(findImageType(ICO)).toBe("image/x-icon")
    expect(findImageType(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg")
    expect(findImageType(new TextEncoder().encode("GIF89a"))).toBe("image/gif")
    expect(findImageType(new TextEncoder().encode("RIFF1234WEBPVP8 "))).toBe("image/webp")
  })

  it("should refuse an SVG and an HTML page", () => {
    expect(findImageType(new TextEncoder().encode("<svg onload='alert(1)'>"))).toBeUndefined()
    expect(findImageType(new TextEncoder().encode("<!doctype html>"))).toBeUndefined()
  })
})

describe("createFaviconService", () => {
  it("should fetch the site's own icon from the checked address", async () => {
    const { sent, transport } = createFakeNetwork()

    const favicon = await createFaviconService(transport).findFavicon("Acme.com")

    expect(favicon).toEqual({ body: expect.anything(), contentType: "image/png" })
    expect(sent).toEqual([{ url: "https://acme.com/favicon.ico", address: PUBLIC_ADDRESS }])
  })

  it("should take the content type from the bytes, not the server", async () => {
    const { transport } = createFakeNetwork({
      respond: () => new Response(ICO, { headers: { "content-type": "text/html" } }),
    })

    const favicon = await createFaviconService(transport).findFavicon("acme.com")

    expect(favicon).toMatchObject({ contentType: "image/x-icon" })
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
  ])("should send nothing for the hostname %p", async hostname => {
    const { sent, transport } = createFakeNetwork()

    expect(await createFaviconService(transport).findFavicon(hostname)).toBeNull()
    expect(sent).toEqual([])
  })

  it("should refuse a name that resolves to a private address", async () => {
    const { sent, transport } = createFakeNetwork({ addresses: { "acme.com": ["10.0.0.5"] } })

    expect(await createFaviconService(transport).findFavicon("acme.com")).toBeNull()
    expect(sent).toEqual([])
  })

  it("should refuse a name when any one of its addresses is private", async () => {
    const { sent, transport } = createFakeNetwork({
      addresses: { "acme.com": [PUBLIC_ADDRESS, "169.254.169.254"] },
    })

    expect(await createFaviconService(transport).findFavicon("acme.com")).toBeNull()
    expect(sent).toEqual([])
  })

  it("should refuse a name that resolves to nothing", async () => {
    const { transport } = createFakeNetwork({ addresses: { "acme.com": [] } })

    expect(await createFaviconService(transport).findFavicon("acme.com")).toBeNull()
  })

  it("should try IPv4 first and fall back to IPv6", async () => {
    const ipv6 = "2606:4700:4700::1111"
    const sent: string[] = []
    const transport: FaviconTransport = {
      resolve: async () => [ipv6, PUBLIC_ADDRESS],
      request: async (_url, address) => {
        sent.push(address)

        if (address === PUBLIC_ADDRESS) {
          throw new Error("no route")
        }

        return new Response(PNG)
      },
    }

    const favicon = await createFaviconService(transport).findFavicon("acme.com")

    expect(favicon).toMatchObject({ contentType: "image/png" })
    expect(sent).toEqual([PUBLIC_ADDRESS, ipv6])
  })

  it("should follow a redirect to a public host and check it again", async () => {
    const { sent, transport } = createFakeNetwork({
      addresses: { "cdn.acme.com": [OTHER_PUBLIC_ADDRESS] },
      respond: url =>
        url.hostname === "acme.com"
          ? redirectTo("https://cdn.acme.com/icon.ico")
          : new Response(PNG),
    })

    const favicon = await createFaviconService(transport).findFavicon("acme.com")

    expect(favicon).toMatchObject({ contentType: "image/png" })
    expect(sent.at(-1)).toEqual({
      url: "https://cdn.acme.com/icon.ico",
      address: OTHER_PUBLIC_ADDRESS,
    })
  })

  it.each([
    ["an IP address", "http://169.254.169.254/latest/meta-data"],
    ["an IPv6 address", "http://[::1]/favicon.ico"],
    ["a decimal IP address", "http://2130706433/favicon.ico"],
    ["another port", "https://cdn.acme.com:8443/favicon.ico"],
    ["another scheme", "file:///etc/passwd"],
    ["credentials", "https://user:secret@cdn.acme.com/favicon.ico"],
  ])("should stop at a redirect to %s", async (_name, location) => {
    const { sent, transport } = createFakeNetwork({ respond: () => redirectTo(location) })

    expect(await createFaviconService(transport).findFavicon("acme.com")).toBeNull()
    expect(sent).toHaveLength(1)
  })

  it("should stop at a redirect to a name that resolves to a private address", async () => {
    const { sent, transport } = createFakeNetwork({
      addresses: { "inner.acme.com": ["192.168.1.10"] },
      respond: () => redirectTo("https://inner.acme.com/favicon.ico"),
    })

    expect(await createFaviconService(transport).findFavicon("acme.com")).toBeNull()
    expect(sent).toHaveLength(1)
  })

  it("should stop after three redirects", async () => {
    const { sent, transport } = createFakeNetwork({
      respond: url => redirectTo(`https://${url.hostname}/next`),
    })

    expect(await createFaviconService(transport).findFavicon("acme.com")).toBeNull()
    expect(sent).toHaveLength(4)
  })

  it("should refuse a body that declares itself too big", async () => {
    const { transport } = createFakeNetwork({
      respond: () => new Response(PNG, { headers: { "content-length": "999999" } }),
    })

    expect(await createFaviconService(transport).findFavicon("acme.com")).toBeNull()
  })

  it("should stop reading a body that runs past the limit without declaring it", async () => {
    let pulls = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1
        controller.enqueue(new Uint8Array(64 * 1024))
      },
    })
    const { transport } = createFakeNetwork({ respond: () => new Response(stream) })

    expect(await createFaviconService(transport).findFavicon("acme.com")).toBeNull()
    expect(pulls).toBeLessThan(6)
  })

  it("should treat an error page and a page that is no image as no icon", async () => {
    const missing = createFakeNetwork({
      respond: () => new Response(PNG, { status: 404 }),
    })
    const html = createFakeNetwork({ respond: () => new Response("<!doctype html>") })

    expect(await createFaviconService(missing.transport).findFavicon("acme.com")).toBeNull()
    expect(await createFaviconService(html.transport).findFavicon("acme.com")).toBeNull()
  })

  it("should treat a network failure as no icon, without rejecting", async () => {
    const { transport } = createFakeNetwork({
      respond: () => {
        throw new Error("connect ECONNREFUSED 93.184.216.34:443")
      },
    })

    expect(await createFaviconService(transport).findFavicon("acme.com")).toBeNull()
  })

  it("should give up on a host that never answers", async () => {
    const transport: FaviconTransport = {
      resolve: () => new Promise(() => {}),
      request: () => new Promise(() => {}),
    }

    expect(await createFaviconService(transport).findFavicon("acme.com")).toBeNull()
  }, 5000)

  it("should cache an icon until it expires", async () => {
    let time = 0
    const { sent, transport } = createFakeNetwork()
    const service = createFaviconService(transport, () => time)

    await service.findFavicon("acme.com")
    time = ICON_TTL_MS - 1
    await service.findFavicon("acme.com")
    expect(sent).toHaveLength(1)

    time = ICON_TTL_MS
    await service.findFavicon("acme.com")
    expect(sent).toHaveLength(2)
  })

  it("should cache a miss for a shorter time", async () => {
    let time = 0
    const { sent, transport } = createFakeNetwork({
      respond: () => new Response(null, { status: 404 }),
    })
    const service = createFaviconService(transport, () => time)

    await service.findFavicon("acme.com")
    await service.findFavicon("acme.com")
    expect(sent).toHaveLength(1)

    time = MISS_TTL_MS
    await service.findFavicon("acme.com")
    expect(sent).toHaveLength(2)
  })

  it("should share one load between requests for the same host", async () => {
    const { sent, transport } = createFakeNetwork()
    const service = createFaviconService(transport)

    await Promise.all([service.findFavicon("acme.com"), service.findFavicon("acme.com")])

    expect(sent).toHaveLength(1)
  })

  it("should answer busy instead of starting too many loads", async () => {
    const transport: FaviconTransport = {
      resolve: () => new Promise(() => {}),
      request: () => new Promise(() => {}),
    }
    const service = createFaviconService(transport)

    for (let index = 0; index < 32; index += 1) {
      void service.findFavicon(`site-${index}.com`)
    }

    expect(await service.findFavicon("one-more.com")).toBe("busy")
  })

  it("should drop the oldest entries past the entry limit", async () => {
    const { sent, transport } = createFakeNetwork()
    const service = createFaviconService(transport)

    for (let index = 0; index <= 2000; index += 1) {
      await service.findFavicon(`site-${index}.com`)
    }

    await service.findFavicon("site-2000.com")
    expect(sent).toHaveLength(2001)

    await service.findFavicon("site-0.com")
    expect(sent).toHaveLength(2002)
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
