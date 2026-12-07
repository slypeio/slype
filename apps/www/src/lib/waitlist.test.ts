import { afterAll, beforeEach, describe, expect, it } from "bun:test"
import { handleWaitlist, type WaitlistEnv } from "~/lib/waitlist"
import { WAITLIST_PATH } from "~/lib/waitlist-path"

interface ChuteCall {
  path: string
  authorization: string | null
  body: Record<string, unknown>
}

// A stand-in for Chute and for Turnstile's siteverify, on one local port.
let chuteCalls: ChuteCall[] = []
let chuteAnswer: { status: number; body: unknown } = { status: 200, body: {} }
let verifyBodies: URLSearchParams[] = []

const stub = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url)

    if (pathname === "/siteverify") {
      const body = new URLSearchParams(await request.text())
      verifyBodies.push(body)
      return Response.json({ success: body.get("response") === "good-token" })
    }

    chuteCalls.push({
      path: pathname,
      authorization: request.headers.get("authorization"),
      body: (await request.json()) as Record<string, unknown>,
    })
    return Response.json(chuteAnswer.body, { status: chuteAnswer.status })
  },
})

afterAll(() => stub.stop(true))

const ENV: WaitlistEnv = {
  CHUTE_URL: stub.url.href,
  CHUTE_API_KEY: "chute-key",
  CHUTE_WORKSPACE: "slype",
  TURNSTILE_SECRET_KEY: "turnstile-secret",
}

const OPTIONS = { siteverifyUrl: new URL("/siteverify", stub.url).href }

const CONTACT = { id: "contact_1", email: "ada@example.com" }

function post(body: unknown) {
  return new Request(`https://slype.io${WAITLIST_PATH}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": "Test browser",
      referer: "https://slype.io/",
      "cf-connecting-ip": "203.0.113.7",
    },
    body: JSON.stringify(body),
  })
}

async function send(request: Request, env = ENV) {
  const response = await handleWaitlist(request, env, OPTIONS)
  const { message } = (await response.json()) as { message: string }
  return { status: response.status, message }
}

beforeEach(() => {
  chuteCalls = []
  verifyBodies = []
  chuteAnswer = {
    status: 200,
    body: { result: "pending_confirmation", contact: CONTACT, messageId: "message_1" },
  }
})

describe("handleWaitlist", () => {
  it("should subscribe the address to the waitlist topic with double opt-in", async () => {
    const { status, message } = await send(
      post({ email: " ada@example.com ", token: "good-token" }),
    )

    expect(status).toBe(200)
    expect(message).toBe("Check your inbox to confirm your address.")
    expect(chuteCalls).toEqual([
      {
        path: "/v1/workspaces/slype/contacts/subscribe",
        authorization: "Bearer chute-key",
        body: {
          email: "ada@example.com",
          source: "slype.io",
          topics: ["cloud-waitlist"],
          doubleOptIn: true,
          userAgent: "Test browser",
          pageUrl: "https://slype.io/",
        },
      },
    ])
  })

  it("should send no IP address to Chute or Turnstile", async () => {
    await send(post({ email: "ada@example.com", token: "good-token" }))

    expect(JSON.stringify(chuteCalls)).not.toContain("203.0.113.7")
    expect(verifyBodies[0]?.has("remoteip")).toBe(false)
  })

  it("should answer 404 when any setting is missing or empty", async () => {
    for (const key of Object.keys(ENV) as (keyof WaitlistEnv)[]) {
      const { status } = await send(post({ email: "ada@example.com", token: "good-token" }), {
        ...ENV,
        [key]: "",
      })

      expect(status).toBe(404)
    }

    expect(chuteCalls).toHaveLength(0)
  })

  it("should refuse a request that is not a POST", async () => {
    const { status } = await send(new Request(`https://slype.io${WAITLIST_PATH}`))

    expect(status).toBe(405)
  })

  it("should refuse a missing or malformed address before Turnstile", async () => {
    for (const body of [
      { token: "good-token" },
      { email: "not-an-address", token: "good-token" },
    ]) {
      const { status } = await send(post(body))

      expect(status).toBe(400)
    }

    expect(verifyBodies).toHaveLength(0)
    expect(chuteCalls).toHaveLength(0)
  })

  it("should refuse a token Turnstile rejects", async () => {
    const { status, message } = await send(post({ email: "ada@example.com", token: "bad-token" }))

    expect(status).toBe(400)
    expect(message).toContain("human")
    expect(chuteCalls).toHaveLength(0)
  })

  it("should answer an address that unsubscribed as if it were new", async () => {
    chuteAnswer = { status: 409, body: {} }

    const { status } = await send(post({ email: "ada@example.com", token: "good-token" }))

    expect(status).toBe(200)
  })

  it("should give Chute's reason when it refuses the address", async () => {
    chuteAnswer = {
      status: 422,
      body: { code: "ADDRESS_REJECTED", data: { reason: "disposable" } },
    }

    const { status, message } = await send(post({ email: "ada@example.com", token: "good-token" }))

    expect(status).toBe(422)
    expect(message).toBe("Use a permanent address, not a disposable one.")
  })

  it("should pass on Chute's rate limit", async () => {
    chuteAnswer = { status: 429, body: {} }

    const { status } = await send(post({ email: "ada@example.com", token: "good-token" }))

    expect(status).toBe(429)
  })

  it("should answer 502 when Chute fails", async () => {
    chuteAnswer = { status: 500, body: {} }
    const originalError = console.error
    console.error = () => {}

    try {
      const { status } = await send(post({ email: "ada@example.com", token: "good-token" }))

      expect(status).toBe(502)
    } finally {
      console.error = originalError
    }
  })
})
