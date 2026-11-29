import { describe, expect, it } from "bun:test"
import { createClient } from "@slype/database/client"
import { createPostgresLinkLookup } from "@slype/redirect/postgres"
import { createApp, MAX_BODY_BYTES, MAX_EDGE_BODY_BYTES } from "./app"
import { createAuth } from "./lib/auth"
import { createTestAnalytics } from "./services/analytics/test-analytics"
import { caddyDomainSetup } from "./services/domains/caddy-setup"
import { createDnsResolver } from "./services/domains/dns"
import { createFaviconService } from "./services/favicons"

// None of these tests reach the database, so they run on a machine with no Postgres.
const db = createClient("postgresql://localhost/unused")
const auth = createAuth({
  db,
  secret: "test-secret-that-is-long-enough-to-pass",
  baseURL: "http://localhost:6773",
})
const services = {
  db,
  auth,
  linkLookup: createPostgresLinkLookup(db),
  domains: {
    resolver: createDnsResolver(),
    setup: caddyDomainSetup,
    invalidateDomain() {},
    dashboardHostname: "localhost",
  },
  dubFetch: async () => new Response(null, { status: 500 }),
  analytics: createTestAnalytics().analytics,
  favicons: createFaviconService(),
}
const app = createApp(services)

describe("GET /api/health", () => {
  it("answers 200 with an ok status", async () => {
    const response = await app.request("/api/health")

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: "ok" })
  })

  it("reports the revision the image was built from", async () => {
    const response = await createApp({ ...services, revision: "abc123" }).request("/api/health")

    expect(await response.json()).toEqual({ status: "ok", revision: "abc123" })
  })
})

describe("unknown routes", () => {
  it("answers 404", async () => {
    const response = await app.request("/api/missing")

    expect(response.status).toBe(404)
  })

  it("answers 404 for an unknown procedure", async () => {
    const response = await app.request("/api/rpc/missing", {
      method: "POST",
      headers: { "x-csrf-token": "orpc" },
    })

    expect(response.status).toBe(404)
  })
})

describe("POST /api/rpc/instance/get", () => {
  async function readInstance(highseatSite: string | null) {
    const instanceApp = createApp({
      db,
      auth,
      linkLookup: createPostgresLinkLookup(db),
      domains: {
        resolver: createDnsResolver(),
        setup: caddyDomainSetup,
        invalidateDomain() {},
        dashboardHostname: "localhost",
      },
      dubFetch: async () => new Response(null, { status: 500 }),
      analytics: createTestAnalytics(highseatSite).analytics,
      favicons: createFaviconService(),
    })
    const response = await instanceApp.request("/api/rpc/instance/get", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": "orpc" },
      body: JSON.stringify({ json: null, meta: [] }),
    })

    return { status: response.status, body: (await response.json()) as { json: unknown } }
  }

  it("names no Highseat site while tracking is off, so the dashboard loads no tracker", async () => {
    const { status, body } = await readInstance(null)

    expect(status).toBe(200)
    expect(body.json).toMatchObject({ highseatSite: null })
  })

  it("names the site to a signed-out visitor while tracking is on", async () => {
    const { body } = await readInstance("site_slype_test")

    expect(body.json).toMatchObject({ highseatSite: "site_slype_test" })
  })
})

describe("request body limits", () => {
  const encoder = new TextEncoder()
  const boundary = "slype-test-boundary"
  const multipartType = `multipart/form-data; boundary=${boundary}`
  const edgeApp = createApp({ ...services, edgeSecret: "edge-secret" })

  /** An RPC body for `instance/get` of exactly `size` bytes, padded inside its JSON. */
  function getJsonBody(size: number) {
    const empty = JSON.stringify({ json: { padding: "" }, meta: [] })

    return JSON.stringify({ json: { padding: "x".repeat(size - empty.length) }, meta: [] })
  }

  /** A multipart RPC body of exactly `size` bytes, padded inside its file. */
  function getMultipartBody(size: number) {
    const head = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="data"',
      "",
      JSON.stringify({ json: null, meta: [], maps: [] }),
      `--${boundary}`,
      'Content-Disposition: form-data; name="0"; filename="icon.png"',
      "Content-Type: image/png",
      "",
      "",
    ].join("\r\n")
    const tail = `\r\n--${boundary}--\r\n`

    return head + "x".repeat(size - head.length - tail.length) + tail
  }

  function postRpc(body: string, contentType = "application/json") {
    return app.request("/api/rpc/instance/get", {
      method: "POST",
      headers: {
        "content-type": contentType,
        "content-length": String(encoder.encode(body).length),
        "x-csrf-token": "orpc",
      },
      body,
    })
  }

  /** A body with no declared length that counts every byte the app reads from it. */
  function createStream(chunkSize: number, chunks: number) {
    let sent = 0
    let read = 0
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (sent === chunks) {
            controller.close()
            return
          }

          sent += 1
          read += chunkSize
          controller.enqueue(new Uint8Array(chunkSize).fill(32))
        },
      },
      // Nothing is read ahead, so the count is what the app pulled.
      { highWaterMark: 0 },
    )

    return { body, getRead: () => read }
  }

  it("answers a JSON call just under the limit", async () => {
    const response = await postRpc(getJsonBody(MAX_BODY_BYTES - 1))

    expect(response.status).toBe(200)
  })

  it("answers a JSON call at the limit", async () => {
    const response = await postRpc(getJsonBody(MAX_BODY_BYTES))

    expect(response.status).toBe(200)
  })

  it("refuses a JSON call over the limit with 413", async () => {
    const response = await postRpc(getJsonBody(MAX_BODY_BYTES + 1))

    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ code: "PAYLOAD_TOO_LARGE", status: 413 })
  })

  it("answers a multipart call just under the limit", async () => {
    const response = await postRpc(getMultipartBody(MAX_BODY_BYTES - 1), multipartType)

    expect(response.status).toBe(200)
  })

  it("answers a multipart call at the limit", async () => {
    const body = getMultipartBody(MAX_BODY_BYTES)
    const response = await postRpc(body, multipartType)

    expect(encoder.encode(body).length).toBe(MAX_BODY_BYTES)
    expect(response.status).toBe(200)
  })

  it("refuses a multipart call over the limit with 413", async () => {
    const response = await postRpc(getMultipartBody(MAX_BODY_BYTES + 1), multipartType)

    expect(response.status).toBe(413)
  })

  it("refuses a declared length over the limit before reading the body", async () => {
    const stream = createStream(1024, 1)
    const response = await app.request("/api/rpc/instance/get", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(MAX_BODY_BYTES + 1),
        "x-csrf-token": "orpc",
      },
      body: stream.body,
    })

    expect(response.status).toBe(413)
    expect(stream.getRead()).toBe(0)
  })

  it("stops reading a streamed body once it passes the limit", async () => {
    const chunkSize = 64 * 1024
    const stream = createStream(chunkSize, 100)
    const response = await app.request("/api/rpc/instance/get", {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": "orpc" },
      body: stream.body,
    })

    expect(response.status).toBe(413)
    expect(stream.getRead()).toBeLessThanOrEqual(MAX_BODY_BYTES + 2 * chunkSize)
  })

  it("refuses a REST body over the limit with 413", async () => {
    const body = JSON.stringify({ url: "https://example.com", notes: "x".repeat(MAX_BODY_BYTES) })
    const response = await app.request("/api/v1/links", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer slype_unknown" },
      body,
    })

    expect(response.status).toBe(413)
  })

  it("refuses an auth body over the limit with 413", async () => {
    const response = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:6773" },
      body: JSON.stringify({ email: "x".repeat(MAX_BODY_BYTES), password: "secret" }),
    })

    expect(response.status).toBe(413)
  })

  it("lets the Worker send a click batch over the dashboard limit", async () => {
    const body = JSON.stringify({ clicks: [], padding: "x".repeat(MAX_BODY_BYTES) })
    const response = await edgeApp.request("/api/edge/clicks", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer wrong" },
      body,
    })

    // The body passes the dashboard limit, so only the wrong secret refuses it.
    expect(response.status).toBe(401)
  })

  it("refuses a click batch over the Worker limit with 413", async () => {
    const response = await edgeApp.request("/api/edge/clicks", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(MAX_EDGE_BODY_BYTES + 1),
        authorization: "Bearer edge-secret",
      },
      body: "{}",
    })

    expect(response.status).toBe(413)
  })
})
