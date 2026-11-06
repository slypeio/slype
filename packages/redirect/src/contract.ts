import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { createRedirectHandler } from "./handler"
import type {
  ClickEvent,
  ClickStorage,
  DomainVerificationStatus,
  LinkLookup,
  LinkStatus,
  RedirectDomain,
  RedirectLink,
} from "./types"

interface DomainInput {
  hostname: string
  verificationStatus?: DomainVerificationStatus
  rootUrl?: string
  notFoundUrl?: string
}

interface LinkInput {
  domain: RedirectDomain
  slug: string
  destination: string
  status?: LinkStatus
}

/** What an adapter pair gives the suite. Any store of links and clicks can provide it. */
export interface ContractHarness {
  linkLookup: LinkLookup
  clickStorage: ClickStorage
  createDomain(input: DomainInput): Promise<RedirectDomain>
  createLink(input: LinkInput): Promise<RedirectLink>
  deleteLink(link: RedirectLink): Promise<void>
  deleteDomain(domain: RedirectDomain): Promise<void>
  /** Waits until every recorded click is readable. */
  settleClicks(): Promise<void>
  /** Returns a domain's clicks, oldest first. */
  listClicks(domainId: string): Promise<ClickEvent[]>
  close(): Promise<void>
}

function createHostname() {
  return `${crypto.randomUUID()}.example.com`
}

function createClick(domain: RedirectDomain, overrides?: Partial<ClickEvent>): ClickEvent {
  return {
    linkId: null,
    domainId: domain.id,
    clickedAt: new Date("2026-11-06T12:30:15.250Z"),
    country: null,
    device: null,
    browser: null,
    referrer: null,
    isBot: false,
    ...overrides,
  }
}

/**
 * The behavior every link lookup and click storage must share. A new adapter calls this inside its
 * own test file, with a harness that seeds the adapter's store.
 */
export function runRedirectContract(createHarness: () => Promise<ContractHarness>) {
  let harness: ContractHarness

  async function request(hostname: string, path: string, init?: RequestInit) {
    const { linkLookup, clickStorage } = harness
    const handleRedirect = createRedirectHandler({ linkLookup, clickStorage })
    const tasks: Promise<unknown>[] = []

    const response = await handleRedirect(new Request(`https://${hostname}${path}`, init), task => {
      tasks.push(task)
    })

    await Promise.all(tasks)
    await harness.settleClicks()

    return response
  }

  function createVerifiedDomain(input?: Partial<DomainInput>) {
    return harness.createDomain({
      hostname: createHostname(),
      verificationStatus: "verified",
      ...input,
    })
  }

  beforeAll(async () => {
    harness = await createHarness()
  }, 60_000)

  afterAll(async () => {
    await harness?.close()
  })

  describe("link lookup", () => {
    describe("happy paths", () => {
      it("should find a domain with its URLs", async () => {
        const domain = await createVerifiedDomain({
          rootUrl: "https://acme.com/",
          notFoundUrl: "https://acme.com/missing",
        })

        const found = await harness.linkLookup.findDomain(domain.hostname)

        expect(found).toEqual({
          id: domain.id,
          hostname: domain.hostname,
          verificationStatus: "verified",
          rootUrl: "https://acme.com/",
          notFoundUrl: "https://acme.com/missing",
        })
      })

      it("should find a domain by a hostname in another case", async () => {
        const domain = await createVerifiedDomain()

        const found = await harness.linkLookup.findDomain(domain.hostname.toUpperCase())

        expect(found?.id).toBe(domain.id)
      })

      it("should find a link with its destination and status", async () => {
        const domain = await createVerifiedDomain()
        const link = await harness.createLink({
          domain,
          slug: "launch",
          destination: "https://acme.com/launch",
        })

        const found = await harness.linkLookup.findLink(domain, "launch")

        expect(found).toEqual({
          id: link.id,
          destination: "https://acme.com/launch",
          status: "active",
        })
      })

      it("should find a link by a slug in another case", async () => {
        const domain = await createVerifiedDomain()
        const link = await harness.createLink({
          domain,
          slug: "Launch",
          destination: "https://acme.com/launch",
        })

        const found = await harness.linkLookup.findLink(domain, "lAUNCH")

        expect(found?.id).toBe(link.id)
      })

      it("should find every link when lookups share a tick", async () => {
        const domain = await createVerifiedDomain()
        const link = await harness.createLink({
          domain,
          slug: "Batched",
          destination: "https://acme.com/batched",
        })

        const found = await Promise.all(
          ["bATCHED", "batched", "Batched"].map(slug => harness.linkLookup.findLink(domain, slug)),
        )

        expect(found.map(result => result?.id)).toEqual([link.id, link.id, link.id])
      })

      it("should report a pending domain as pending", async () => {
        const domain = await harness.createDomain({ hostname: createHostname() })

        const found = await harness.linkLookup.findDomain(domain.hostname)

        expect(found?.verificationStatus).toBe("pending")
      })

      it("should report a blocked link as blocked", async () => {
        const domain = await createVerifiedDomain()
        await harness.createLink({
          domain,
          slug: "phishing",
          destination: "https://bad.example.net/",
          status: "blocked",
        })

        const found = await harness.linkLookup.findLink(domain, "phishing")

        expect(found?.status).toBe("blocked")
      })
    })

    describe("sad paths", () => {
      it("should return null for an unknown hostname", async () => {
        expect(await harness.linkLookup.findDomain(createHostname())).toBeNull()
      })

      it("should return null for an unknown slug", async () => {
        const domain = await createVerifiedDomain()

        expect(await harness.linkLookup.findLink(domain, "missing")).toBeNull()
      })
    })

    describe("edge cases", () => {
      it("should keep the same slug apart on two domains", async () => {
        const firstDomain = await createVerifiedDomain()
        const secondDomain = await createVerifiedDomain()
        await harness.createLink({
          domain: firstDomain,
          slug: "docs",
          destination: "https://first.example.org/docs",
        })
        await harness.createLink({
          domain: secondDomain,
          slug: "docs",
          destination: "https://second.example.org/docs",
        })

        const found = await harness.linkLookup.findLink(secondDomain, "docs")

        expect(found?.destination).toBe("https://second.example.org/docs")
      })
    })
  })

  describe("click storage", () => {
    describe("happy paths", () => {
      it("should store a click with all of its fields", async () => {
        const domain = await createVerifiedDomain()
        const link = await harness.createLink({
          domain,
          slug: "launch",
          destination: "https://acme.com/launch",
        })
        const click = createClick(domain, {
          linkId: link.id,
          country: "PL",
          device: "mobile",
          browser: "Firefox",
          referrer: "https://news.example.org/post",
          isBot: true,
        })

        await harness.clickStorage.record(click)
        await harness.settleClicks()

        expect(await harness.listClicks(domain.id)).toEqual([click])
      })

      it("should store a root click with no link", async () => {
        const domain = await createVerifiedDomain()
        const click = createClick(domain)

        await harness.clickStorage.record(click)
        await harness.settleClicks()

        expect(await harness.listClicks(domain.id)).toEqual([click])
      })
    })

    describe("edge cases", () => {
      it("should keep the other clicks in a batch with a deleted link", async () => {
        const domain = await createVerifiedDomain()
        const keptLink = await harness.createLink({
          domain,
          slug: "kept",
          destination: "https://acme.com/kept",
        })
        const deletedLink = await harness.createLink({
          domain,
          slug: "deleted",
          destination: "https://acme.com/deleted",
        })
        await harness.deleteLink(deletedLink)

        await harness.clickStorage.record(createClick(domain, { linkId: keptLink.id }))
        await harness.clickStorage.record(createClick(domain, { linkId: deletedLink.id }))
        await harness.clickStorage.record(createClick(domain))
        await harness.settleClicks()

        const clicks = await harness.listClicks(domain.id)

        expect(clicks).toHaveLength(2)
        expect(clicks.map(click => click.linkId)).toEqual(
          expect.arrayContaining([keptLink.id, null]),
        )
      })

      it("should keep the other clicks in a batch with a deleted domain", async () => {
        const keptDomain = await createVerifiedDomain()
        const deletedDomain = await createVerifiedDomain()
        await harness.deleteDomain(deletedDomain)

        await harness.clickStorage.record(createClick(deletedDomain))
        await harness.clickStorage.record(createClick(keptDomain))
        await harness.settleClicks()

        expect(await harness.listClicks(keptDomain.id)).toHaveLength(1)
      })
    })
  })

  describe("redirect flow", () => {
    describe("happy paths", () => {
      it("should answer 302 for an active link and record its click", async () => {
        const domain = await createVerifiedDomain()
        const link = await harness.createLink({
          domain,
          slug: "launch",
          destination: "https://acme.com/launch",
        })

        const response = await request(domain.hostname, "/launch", {
          headers: { Referer: "https://news.example.org/post" },
        })

        expect(response.status).toBe(302)
        expect(response.headers.get("location")).toBe("https://acme.com/launch")
        expect(await harness.listClicks(domain.id)).toMatchObject([
          { linkId: link.id, referrer: "https://news.example.org/post" },
        ])
      })

      it("should store the details a request gives about its visitor", async () => {
        const domain = await createVerifiedDomain()
        await harness.createLink({
          domain,
          slug: "details",
          destination: "https://acme.com/details",
        })

        await request(domain.hostname, "/details", {
          headers: {
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
          },
        })

        expect(await harness.listClicks(domain.id)).toMatchObject([
          { device: "desktop", browser: "Firefox", isBot: false },
        ])
      })

      it("should store a bot's click with the bot flag", async () => {
        const domain = await createVerifiedDomain()
        await harness.createLink({
          domain,
          slug: "crawled",
          destination: "https://acme.com/crawled",
        })

        const response = await request(domain.hostname, "/crawled", {
          headers: { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" },
        })

        expect(response.status).toBe(302)
        expect(await harness.listClicks(domain.id)).toMatchObject([{ isBot: true }])
      })

      it("should send the root path to the root URL and record a root click", async () => {
        const domain = await createVerifiedDomain({ rootUrl: "https://acme.com/" })

        const response = await request(domain.hostname, "/")

        expect(response.status).toBe(302)
        expect(response.headers.get("location")).toBe("https://acme.com/")
        expect(await harness.listClicks(domain.id)).toMatchObject([{ linkId: null }])
      })

      it("should send a missing slug to the 404 URL without a click", async () => {
        const domain = await createVerifiedDomain({ notFoundUrl: "https://acme.com/missing" })

        const response = await request(domain.hostname, "/nothing-here")

        expect(response.status).toBe(302)
        expect(response.headers.get("location")).toBe("https://acme.com/missing")
        expect(await harness.listClicks(domain.id)).toEqual([])
      })
    })

    describe("sad paths", () => {
      it("should answer 410 for a blocked link and hide its destination", async () => {
        const domain = await createVerifiedDomain({ notFoundUrl: "https://acme.com/missing" })
        await harness.createLink({
          domain,
          slug: "phishing",
          destination: "https://bad.example.net/",
          status: "blocked",
        })

        const response = await request(domain.hostname, "/phishing")

        expect(response.status).toBe(410)
        expect(response.headers.get("location")).toBeNull()
        expect(await response.text()).not.toContain("bad.example.net")
        expect(await harness.listClicks(domain.id)).toEqual([])
      })

      it("should treat an archived link as a missing slug", async () => {
        const domain = await createVerifiedDomain({ notFoundUrl: "https://acme.com/missing" })
        await harness.createLink({
          domain,
          slug: "old",
          destination: "https://acme.com/old",
          status: "archived",
        })

        const response = await request(domain.hostname, "/old")

        expect(response.headers.get("location")).toBe("https://acme.com/missing")
        expect(await harness.listClicks(domain.id)).toEqual([])
      })

      it("should answer 404 for a missing slug on a domain with no 404 URL", async () => {
        const domain = await createVerifiedDomain()

        const response = await request(domain.hostname, "/nothing-here")

        expect(response.status).toBe(404)
      })

      it("should answer 404 for the root path on a domain with no root URL", async () => {
        const domain = await createVerifiedDomain()

        const response = await request(domain.hostname, "/")

        expect(response.status).toBe(404)
        expect(await harness.listClicks(domain.id)).toEqual([])
      })

      it("should answer 404 for an unknown hostname", async () => {
        const response = await request(createHostname(), "/launch")

        expect(response.status).toBe(404)
      })

      it("should serve nothing from a domain that is still pending", async () => {
        const domain = await harness.createDomain({
          hostname: createHostname(),
          rootUrl: "https://attacker.example.net/",
          notFoundUrl: "https://attacker.example.net/",
        })
        await harness.createLink({
          domain,
          slug: "login",
          destination: "https://attacker.example.net/login",
        })

        const response = await request(domain.hostname, "/login")

        expect(response.status).toBe(404)
        expect(response.headers.get("location")).toBeNull()
        expect(await harness.listClicks(domain.id)).toEqual([])
      })
    })
  })
}
