import { describe, expect, it } from "bun:test"
import { createKvClient } from "./kv"

const TOKEN = "cloudflare-token-value"
const NAMESPACE_URL =
  "https://api.cloudflare.com/client/v4/accounts/account-1/storage/kv/namespaces/namespace-1"

interface SentRequest {
  method: string
  url: string
  authorization: string | null
  body: unknown
}

/** Answers every request with the next response, and records what was sent. */
function createFakeFetch(responses: unknown[], status = 200) {
  const sent: SentRequest[] = []

  async function fakeFetch(input: string | URL | Request, init?: RequestInit) {
    const headers = new Headers(init?.headers)

    sent.push({
      method: init?.method ?? "GET",
      url: input instanceof Request ? input.url : input.toString(),
      authorization: headers.get("authorization"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    })

    return Response.json(responses.shift(), { status })
  }

  return { sent, fetch: fakeFetch as typeof fetch }
}

function createClient(fakeFetch: typeof fetch) {
  return createKvClient({
    accountId: "account-1",
    namespaceId: "namespace-1",
    apiToken: TOKEN,
    fetch: fakeFetch,
  })
}

describe("createKvClient", () => {
  describe("happy paths", () => {
    it("should write entries through the bulk endpoint with the token", async () => {
      const fake = createFakeFetch([{ success: true, result: { successful_key_count: 1 } }])

      await createClient(fake.fetch).putMany([{ key: "go.acme.com/launch", value: "{}" }])

      expect(fake.sent).toEqual([
        {
          method: "PUT",
          url: `${NAMESPACE_URL}/bulk`,
          authorization: `Bearer ${TOKEN}`,
          body: [{ key: "go.acme.com/launch", value: "{}" }],
        },
      ])
    })

    it("should delete keys through the bulk delete endpoint", async () => {
      const fake = createFakeFetch([{ success: true, result: {} }])

      await createClient(fake.fetch).deleteMany(["go.acme.com/gone"])

      expect(fake.sent).toMatchObject([
        { method: "POST", url: `${NAMESPACE_URL}/bulk/delete`, body: ["go.acme.com/gone"] },
      ])
    })

    it("should follow the cursor through every page of keys", async () => {
      const fake = createFakeFetch([
        {
          success: true,
          result: [{ name: "go.acme.com/a", metadata: { hash: "0123456789abcdef" } }],
          result_info: { cursor: "next" },
        },
        { success: true, result: [{ name: "go.acme.com/b" }], result_info: { cursor: "" } },
      ])

      const keys = await createClient(fake.fetch).listKeys("go.acme.com/")

      expect(keys).toEqual([
        { name: "go.acme.com/a", hash: "0123456789abcdef" },
        { name: "go.acme.com/b" },
      ])
      expect(new URL(fake.sent[1]?.url ?? "").searchParams.get("cursor")).toBe("next")
    })
  })

  describe("sad paths", () => {
    it("should throw Cloudflare's message on a refused request", async () => {
      const fake = createFakeFetch(
        [{ success: false, errors: [{ code: 10_000, message: "Authentication error" }] }],
        403,
      )

      const error = await createClient(fake.fetch)
        .putMany([{ key: "a", value: "b" }])
        .catch((error: unknown) => error)

      expect(error).toMatchObject({
        message: "Cloudflare KV answered 403 to PUT: Authentication error",
      })
    })

    it("should throw when Cloudflare refuses some keys", async () => {
      const fake = createFakeFetch([{ success: true, result: { unsuccessful_keys: ["a"] } }])

      const error = await createClient(fake.fetch)
        .putMany([{ key: "a", value: "b" }])
        .catch((error: unknown) => error)

      expect(error).toMatchObject({ message: "Cloudflare KV refused 1 keys" })
    })

    it("should keep the token out of a network error", async () => {
      const failingFetch = (async () => {
        throw new Error(`fetch failed with authorization: Bearer ${TOKEN}`)
      }) as unknown as typeof fetch

      const error = await createClient(failingFetch)
        .deleteMany(["a"])
        .catch((error: unknown) => error)

      expect(String(error)).not.toContain(TOKEN)
    })
  })

  describe("edge cases", () => {
    it("should split a write of more than 10,000 entries", async () => {
      const fake = createFakeFetch([
        { success: true, result: {} },
        { success: true, result: {} },
      ])
      const entries = Array.from({ length: 10_001 }, (_, index) => ({
        key: `go.acme.com/${index}`,
        value: "{}",
      }))

      await createClient(fake.fetch).putMany(entries)

      expect(fake.sent.map(({ body }) => (body as unknown[]).length)).toEqual([10_000, 1])
    })

    it("should send nothing for an empty write", async () => {
      const fake = createFakeFetch([])

      await createClient(fake.fetch).putMany([])

      expect(fake.sent).toEqual([])
    })
  })
})
