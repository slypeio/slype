import { afterEach, beforeEach, describe, expect, it, type Mock, spyOn } from "bun:test"
import { createFetch } from "../lib/client-ip"
import { createCountryLookup } from "./country-lookup"

const DATABASE_PATH = new URL("testdata/country-test.mmdb", import.meta.url).pathname
const PROXY = "192.0.2.10"
// Traefik on the overlay network, and a Cloudflare edge that connects to it.
const TRAEFIK = "10.0.1.5"
const CLOUDFLARE_EDGE = "162.158.1.1"
const BEHIND_CLOUDFLARE = ["cloudflare", "10.0.1.0/24"]

// These addresses are in the test database.
const BRITISH_IP = "81.2.69.160"
const AMERICAN_IP = "216.160.83.56"
const JAPANESE_IP = "2001:218::1"

/** Sends a request through `createFetch`, as a connection from `peer`, and returns its country. */
async function findCountry(
  peer: string,
  { trustedProxies = [], headers }: { trustedProxies?: string[]; headers?: HeadersInit } = {},
) {
  const lookup = createCountryLookup({ path: DATABASE_PATH })
  const countries: (string | null)[] = []

  const serverFetch = createFetch(
    {
      fetch(request) {
        countries.push(lookup.findCountry(request))
        return new Response()
      },
    },
    trustedProxies,
  )

  await serverFetch(new Request("https://go.acme.com/launch", { headers }), {
    requestIP: () => ({ address: peer }),
  })

  return countries[0]
}

describe("createCountryLookup", () => {
  let consoleWarn: Mock<typeof console.warn>

  beforeEach(() => {
    consoleWarn = spyOn(console, "warn").mockImplementation(() => {})
  })

  afterEach(() => {
    consoleWarn.mockRestore()
  })

  describe("happy paths", () => {
    it("should find the country of the TCP peer", async () => {
      expect(await findCountry(BRITISH_IP)).toBe("GB")
    })

    it("should find the country of an IPv6 peer", async () => {
      expect(await findCountry(JAPANESE_IP)).toBe("JP")
    })

    it("should read an IPv4 peer in its IPv6 form", async () => {
      expect(await findCountry(`::ffff:${BRITISH_IP}`)).toBe("GB")
    })

    it("should find the client behind a trusted proxy", async () => {
      const country = await findCountry(PROXY, {
        trustedProxies: [PROXY],
        headers: { "x-forwarded-for": BRITISH_IP },
      })

      expect(country).toBe("GB")
    })
  })

  describe("behind Cloudflare", () => {
    it("should read cf-connecting-ip from the edge behind a trusted proxy", async () => {
      const country = await findCountry(TRAEFIK, {
        trustedProxies: BEHIND_CLOUDFLARE,
        headers: { "x-forwarded-for": CLOUDFLARE_EDGE, "cf-connecting-ip": BRITISH_IP },
      })

      expect(country).toBe("GB")
    })

    it("should read cf-connecting-ip from an edge that connects directly", async () => {
      const country = await findCountry(CLOUDFLARE_EDGE, {
        trustedProxies: ["cloudflare"],
        headers: { "cf-connecting-ip": JAPANESE_IP },
      })

      expect(country).toBe("JP")
    })

    it("should ignore cf-connecting-ip without the cloudflare entry", async () => {
      const country = await findCountry(TRAEFIK, {
        trustedProxies: ["10.0.1.0/24"],
        headers: { "x-forwarded-for": CLOUDFLARE_EDGE, "cf-connecting-ip": BRITISH_IP },
      })

      expect(country).not.toBe("GB")
    })

    it("should ignore cf-connecting-ip from a client that skips Cloudflare", async () => {
      const country = await findCountry(TRAEFIK, {
        trustedProxies: BEHIND_CLOUDFLARE,
        headers: { "x-forwarded-for": AMERICAN_IP, "cf-connecting-ip": BRITISH_IP },
      })

      expect(country).toBe("US")
    })

    it("should ignore cf-connecting-ip from a peer outside Cloudflare", async () => {
      const country = await findCountry(AMERICAN_IP, {
        trustedProxies: BEHIND_CLOUDFLARE,
        headers: { "x-forwarded-for": CLOUDFLARE_EDGE, "cf-connecting-ip": BRITISH_IP },
      })

      expect(country).toBe("US")
    })

    it("should ignore an invalid cf-connecting-ip", async () => {
      const country = await findCountry(TRAEFIK, {
        trustedProxies: BEHIND_CLOUDFLARE,
        headers: { "x-forwarded-for": AMERICAN_IP, "cf-connecting-ip": "not-an-ip" },
      })

      expect(country).toBe("US")
    })
  })

  describe("forged headers", () => {
    it("should ignore x-forwarded-for with no trusted proxy", async () => {
      const country = await findCountry(BRITISH_IP, {
        headers: { "x-forwarded-for": AMERICAN_IP },
      })

      expect(country).toBe("GB")
    })

    it("should ignore the country headers a client can send", async () => {
      const country = await findCountry("127.0.0.1", {
        headers: { "cf-ipcountry": "US", "cf-connecting-ip": AMERICAN_IP },
      })

      expect(country).toBeNull()
    })

    it("should ignore an entry a client added before the trusted proxy", async () => {
      const country = await findCountry(PROXY, {
        trustedProxies: [PROXY],
        headers: { "x-forwarded-for": `${AMERICAN_IP}, ${BRITISH_IP}` },
      })

      expect(country).toBe("GB")
    })

    it("should ignore the header from a peer that skips the trusted proxy", async () => {
      const country = await findCountry(BRITISH_IP, {
        trustedProxies: [PROXY],
        headers: { "x-forwarded-for": AMERICAN_IP },
      })

      expect(country).toBe("GB")
    })
  })

  describe("sad paths", () => {
    it("should turn off without a file, and say so", () => {
      const lookup = createCountryLookup({ path: "/missing/country.mmdb" })
      const request = new Request("https://go.acme.com/", {
        headers: { "x-forwarded-for": BRITISH_IP },
      })

      expect(lookup.findCountry(request)).toBeNull()
      expect(consoleWarn).toHaveBeenCalledTimes(1)
    })

    it("should turn off with a corrupt file", () => {
      const path = new URL("testdata/README.md", import.meta.url).pathname
      const lookup = createCountryLookup({ path })
      const request = new Request("https://go.acme.com/", {
        headers: { "x-forwarded-for": BRITISH_IP },
      })

      expect(lookup.findCountry(request)).toBeNull()
    })

    it("should return null for an address the database does not hold", async () => {
      expect(await findCountry("127.0.0.1")).toBeNull()
    })

    it("should return null when every hop is a trusted proxy", async () => {
      expect(await findCountry(PROXY, { trustedProxies: [PROXY] })).toBeNull()
    })

    it("should return null for a request that skipped createFetch", () => {
      const lookup = createCountryLookup({ path: DATABASE_PATH })

      expect(lookup.findCountry(new Request("https://go.acme.com/"))).toBeNull()
    })
  })
})
