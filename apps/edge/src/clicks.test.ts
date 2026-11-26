import { describe, expect, it, mock, spyOn } from "bun:test"
import type { MessageBatch } from "@cloudflare/workers-types"
import type { ClickMessage } from "@slype/redirect/edge"
import { cloudflareCountryLookup, forwardClicks } from "./clicks"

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

function createBatch() {
  const ackAll = mock(() => {})
  const retryAll = mock((_options?: { delaySeconds?: number }) => {})
  const batch = { messages: [{ body: CLICK }], ackAll, retryAll }

  return { batch: batch as unknown as MessageBatch<ClickMessage>, ackAll, retryAll }
}

function createRequest(cf?: Record<string, unknown>) {
  return Object.assign(new Request("https://go.acme.com/"), { cf })
}

describe("forwardClicks", () => {
  it("should acknowledge a batch the app saved", async () => {
    const { batch, ackAll, retryAll } = createBatch()
    const saveClicks = mock(async (_clicks: ClickMessage[]) => {})

    await forwardClicks(batch, { saveClicks })

    expect(saveClicks).toHaveBeenCalledWith([CLICK])
    expect(ackAll).toHaveBeenCalledTimes(1)
    expect(retryAll).not.toHaveBeenCalled()
  })

  it("should retry the whole batch after a delay when the app fails", async () => {
    const consoleError = spyOn(console, "error").mockImplementation(() => {})
    const { batch, ackAll, retryAll } = createBatch()

    await forwardClicks(batch, {
      saveClicks: async () => {
        throw new Error("The app answered 503 to /clicks")
      },
    })
    consoleError.mockRestore()

    expect(ackAll).not.toHaveBeenCalled()
    expect(retryAll).toHaveBeenCalledWith({ delaySeconds: 60 })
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
