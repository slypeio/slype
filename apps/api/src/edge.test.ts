import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import type { ClickMessage } from "@slype/redirect/edge"
import { createTestApp } from "./test-app"

const SECRET = "edge-secret-that-is-long-enough-for-tests"

describe.skipIf(skipWithoutPostgres)("edge routes", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp({ edgeSecret: SECRET })
  }, 60_000)

  afterAll(async () => {
    await testApp?.drop()
  })

  function request(path: string, init: RequestInit = {}, secret = SECRET) {
    const headers = new Headers(init.headers)

    headers.set("authorization", `Bearer ${secret}`)

    return testApp.app.request(`/api/edge${path}`, { ...init, headers })
  }

  function postClicks(clicks: unknown[]) {
    return request("/clicks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clicks }),
    })
  }

  async function createLinkSetup() {
    const owner = await testApp.createOwner()
    const domain = await testApp.createDomain(owner.workspaceId)
    const link = await testApp.db.link.create({
      data: {
        workspaceId: owner.workspaceId,
        domainId: domain.id,
        slug: "Launch",
        destination: "https://acme.com/launch",
      },
    })

    return { domain, link }
  }

  function createClick(domainId: string, linkId: string | null): ClickMessage {
    return {
      id: crypto.randomUUID(),
      linkId,
      domainId,
      clickedAt: "2026-11-26T12:30:15.250Z",
      country: "PL",
      device: "mobile",
      browser: "Firefox",
      referrer: "https://news.example.org/",
      isBot: false,
    }
  }

  describe("access", () => {
    it("should answer 401 to a wrong secret", async () => {
      const response = await request("/domain?hostname=go.acme.com", {}, "wrong")

      expect(response.status).toBe(401)
    })

    it("should answer 401 with no authorization header", async () => {
      const response = await testApp.app.request("/api/edge/domain?hostname=go.acme.com")

      expect(response.status).toBe(401)
    })

    it("should answer 404 on an install with no edge secret", async () => {
      const selfHosted = await createTestApp()
      const response = await selfHosted.app.request("/api/edge/domain?hostname=go.acme.com", {
        headers: { authorization: `Bearer ${SECRET}` },
      })

      await selfHosted.drop()

      expect(response.status).toBe(404)
    })
  })

  describe("lookups", () => {
    it("should find a domain by its hostname in any case", async () => {
      const { domain } = await createLinkSetup()

      const response = await request(`/domain?hostname=${domain.hostname.toUpperCase()}`)

      expect(await response.json()).toEqual({
        domain: {
          id: domain.id,
          hostname: domain.hostname,
          verificationStatus: "pending",
          rootUrl: null,
          notFoundUrl: null,
        },
      })
    })

    it("should find a link by its slug in any case", async () => {
      const { domain, link } = await createLinkSetup()

      const response = await request(`/link?domainId=${domain.id}&slug=lAUNCH`)

      expect(await response.json()).toEqual({
        link: {
          id: link.id,
          domainId: domain.id,
          destination: "https://acme.com/launch",
          status: "active",
        },
        slug: "Launch",
      })
    })

    it("should answer null for an unknown domain and an unknown slug", async () => {
      const { domain } = await createLinkSetup()

      const domainResponse = await request("/domain?hostname=missing.acme.com")
      const linkResponse = await request(`/link?domainId=${domain.id}&slug=missing`)

      expect(await domainResponse.json()).toEqual({ domain: null })
      expect(await linkResponse.json()).toEqual({ link: null, slug: null })
    })

    it("should answer 400 to a slug with a NUL byte", async () => {
      const { domain } = await createLinkSetup()

      const response = await request(`/link?domainId=${domain.id}&slug=a%00b`)

      expect(response.status).toBe(400)
    })
  })

  describe("clicks", () => {
    it("should store a batch of clicks in Postgres", async () => {
      const { domain, link } = await createLinkSetup()
      const linkClick = createClick(domain.id, link.id)
      const rootClick = createClick(domain.id, null)

      const response = await postClicks([linkClick, rootClick])
      const stored = await testApp.db.click.findMany({
        where: { domainId: domain.id },
        orderBy: { linkId: { sort: "asc", nulls: "last" } },
      })

      expect(response.status).toBe(204)
      expect(stored).toEqual([
        { ...linkClick, clickedAt: new Date(linkClick.clickedAt) },
        { ...rootClick, clickedAt: new Date(rootClick.clickedAt) },
      ])
    })

    it("should store a batch delivered twice once", async () => {
      const { domain, link } = await createLinkSetup()
      const clicks = [createClick(domain.id, link.id), createClick(domain.id, link.id)]

      await postClicks(clicks)
      const response = await postClicks(clicks)

      expect(response.status).toBe(204)
      expect(await testApp.db.click.count({ where: { domainId: domain.id } })).toBe(2)
    })

    it("should skip a click on a deleted link and keep the rest", async () => {
      const { domain, link } = await createLinkSetup()

      await testApp.db.link.delete({ where: { id: link.id } })
      await postClicks([createClick(domain.id, link.id), createClick(domain.id, null)])

      expect(await testApp.db.click.count({ where: { domainId: domain.id } })).toBe(1)
    })

    it("should drop a click with no valid ID and store the rest of the batch", async () => {
      const consoleWarn = spyOn(console, "warn").mockImplementation(() => {})
      const { domain, link } = await createLinkSetup()
      const broken = { ...createClick(domain.id, link.id), id: "not-a-uuid" }

      const response = await postClicks([broken, createClick(domain.id, link.id)])
      consoleWarn.mockRestore()

      expect(response.status).toBe(204)
      expect(await testApp.db.click.count({ where: { domainId: domain.id } })).toBe(1)
    })

    it("should empty a bad country and cut a long referrer, and keep the click", async () => {
      const { domain } = await createLinkSetup()
      const click = {
        ...createClick(domain.id, null),
        country: "Poland",
        referrer: `https://news.example.org/${"a".repeat(3000)}`,
      }

      const response = await postClicks([click])
      const stored = await testApp.db.click.findFirstOrThrow({ where: { domainId: domain.id } })

      expect(response.status).toBe(204)
      expect(stored.country).toBeNull()
      expect(stored.referrer).toHaveLength(2048)
    })

    it("should answer 400 to a body that is not a batch", async () => {
      const response = await request("/clicks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clicks: "none" }),
      })

      expect(response.status).toBe(400)
    })
  })
})
