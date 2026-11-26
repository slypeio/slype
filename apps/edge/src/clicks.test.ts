import { describe, expect, it, mock, spyOn } from "bun:test"
import type { MessageBatch } from "@cloudflare/workers-types"
import type { ClickMessage } from "@slype/redirect/edge"
import { AppResponseError } from "./app-client"
import { cloudflareCountryLookup, forwardClicks, getRetryDelay } from "./clicks"

const CLICK: ClickMessage = {
  id: "0198f1d2-0000-7000-8000-000000000003",
  linkId: null,
  domainId: "0198f1d2-0000-7000-8000-000000000001",
  clickedAt: "2026-11-26T12:30:15.250Z",
  country: null,
  device: null,
  browser: null,
  referrer: null,
  isBot: false,
}

function createBatch(attempts = [1]) {
  const ackAll = mock(() => {})
  const messages = attempts.map(attempt => ({
    body: CLICK,
    attempts: attempt,
    retry: mock((_options?: { delaySeconds?: number }) => {}),
  }))
  const batch = { messages, ackAll }

  return { batch: batch as unknown as MessageBatch<ClickMessage>, ackAll, messages }
}

function createRequest(cf?: Record<string, unknown>) {
  return Object.assign(new Request("https://go.acme.com/"), { cf })
}

function failWith(error: Error) {
  return {
    saveClicks: async () => {
      throw error
    },
  }
}

describe("forwardClicks", () => {
  it("should acknowledge a batch the app saved", async () => {
    const { batch, ackAll, messages } = createBatch()
    const saveClicks = mock(async (_clicks: ClickMessage[]) => {})

    await forwardClicks(batch, { saveClicks })

    expect(saveClicks).toHaveBeenCalledWith([CLICK])
    expect(ackAll).toHaveBeenCalledTimes(1)
    expect(messages[0]?.retry).not.toHaveBeenCalled()
  })

  it("should retry each message with a delay that grows with its attempts", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {})
    const { batch, ackAll, messages } = createBatch([1, 3])

    await forwardClicks(batch, failWith(new AppResponseError(503, "/clicks")))
    consoleError.mockRestore()

    expect(ackAll).not.toHaveBeenCalled()
    expect(messages[0]?.retry).toHaveBeenCalledWith({ delaySeconds: 60 })
    expect(messages[1]?.retry).toHaveBeenCalledWith({ delaySeconds: 240 })
  })

  it("should retry when the app cannot be reached", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {})
    const { batch, messages } = createBatch()

    await forwardClicks(batch, failWith(new TypeError("fetch failed")))
    consoleError.mockRestore()

    expect(messages[0]?.retry).toHaveBeenCalledTimes(1)
  })

  it.each([400, 413])("should drop a batch the app refused with %i", async status => {
    const consoleWarn = spyOn(console, "warn").mockImplementation(() => {})
    const { batch, ackAll, messages } = createBatch()

    await forwardClicks(batch, failWith(new AppResponseError(status, "/clicks")))

    expect(ackAll).toHaveBeenCalledTimes(1)
    expect(messages[0]?.retry).not.toHaveBeenCalled()
    expect(consoleWarn).toHaveBeenCalledWith(
      `The app refused 1 clicks with ${status}, dropped them`,
    )
    consoleWarn.mockRestore()
  })

  it.each([401, 403, 404, 408, 429, 500, 503])(
    "should retry a batch the app answered with %i",
    async status => {
      const consoleError = spyOn(console, "error").mockImplementation(() => {})
      const { batch, ackAll, messages } = createBatch()

      await forwardClicks(batch, failWith(new AppResponseError(status, "/clicks")))
      consoleError.mockRestore()

      expect(ackAll).not.toHaveBeenCalled()
      expect(messages[0]?.retry).toHaveBeenCalledWith({ delaySeconds: 60 })
    },
  )
})

describe("getRetryDelay", () => {
  it("should double from 1 minute and stop at 6 hours", () => {
    expect([1, 2, 3, 9, 10, 20].map(getRetryDelay)).toEqual([60, 120, 240, 15_360, 21_600, 21_600])
  })

  it("should cover about 3 days over the 20 retries in wrangler.jsonc", () => {
    const total = Array.from({ length: 20 }, (_, index) => getRetryDelay(index + 1)).reduce(
      (sum, delay) => sum + delay,
      0,
    )

    expect(total / 3600).toBeGreaterThan(72)
  })
})

describe("cloudflareCountryLookup", () => {
  it("should read the country Cloudflare resolved", () => {
    expect(cloudflareCountryLookup.findCountry(createRequest({ country: "PL" }))).toBe("PL")
  })

  it("should answer null for Cloudflare's unknown and Tor codes", () => {
    expect(cloudflareCountryLookup.findCountry(createRequest({ country: "XX" }))).toBeNull()
    expect(cloudflareCountryLookup.findCountry(createRequest({ country: "T1" }))).toBeNull()
  })

  it("should answer null for a request with no Cloudflare data", () => {
    expect(cloudflareCountryLookup.findCountry(createRequest())).toBeNull()
  })
})
