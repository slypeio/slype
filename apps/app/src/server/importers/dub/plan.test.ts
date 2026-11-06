import { describe, expect, it } from "bun:test"
import type { DubLink, DubSnapshot } from "~/server/importers/dub/client"
import { planImport, type WendState } from "~/server/importers/dub/plan"
import { createDubLink } from "~/server/importers/dub/test-dub"

const WORKSPACE_ID = "0195f3a0-0000-7000-8000-000000000001"
const OTHER_WORKSPACE_ID = "0195f3a0-0000-7000-8000-000000000002"
const DOMAIN_ID = "0195f3a0-0000-7000-8000-00000000000a"

const emptyState: WendState = { domains: [], links: [], tags: [] }

const ownDomain = {
  id: DOMAIN_ID,
  workspaceId: WORKSPACE_ID,
  hostname: "go.acme.com",
  shared: false,
  rootUrl: null,
  notFoundUrl: null,
}

const existingLink = {
  id: "0195f3a0-0000-7000-8000-0000000000b1",
  workspaceId: WORKSPACE_ID,
  domainId: DOMAIN_ID,
  slug: "pricing",
  destination: "https://acme.com/pricing",
  status: "active",
  importedClicks: 40,
}

function createSnapshot(links: DubLink[], overrides: Partial<DubSnapshot> = {}): DubSnapshot {
  return {
    workspace: { id: "ws_acme", name: "Acme", slug: "acme" },
    domains: [{ slug: "go.acme.com" }],
    tags: [],
    links,
    ...overrides,
  }
}

function plan(links: DubLink[], state = emptyState, overrides: Partial<DubSnapshot> = {}) {
  return planImport({
    snapshot: createSnapshot(links, overrides),
    state,
    workspaceId: WORKSPACE_ID,
  })
}

describe("planImport", () => {
  describe("happy paths", () => {
    it("should map a Dub link to a Wend link", () => {
      const { newLinks } = plan([
        createDubLink({
          domain: "go.acme.com",
          key: "pricing",
          url: "https://acme.com/pricing?ref=dub",
          title: "Pricing",
          comments: "Used in the newsletter",
          clicks: 40,
          tags: [{ name: "launch" }],
        }),
      ])

      expect(newLinks).toEqual([
        {
          hostname: "go.acme.com",
          slug: "pricing",
          destination: "https://acme.com/pricing?ref=dub",
          title: "Pricing",
          notes: "Used in the newsletter",
          status: "active",
          importedClicks: 40,
          createdAt: new Date("2026-01-15T10:00:00.000Z"),
          tags: ["launch"],
        },
      ])
    })

    it("should store root clicks on the domain and not create a link", () => {
      const { domains, newLinks, report } = plan([
        createDubLink({ domain: "go.acme.com", key: "_root", url: "", clicks: 3335 }),
      ])

      expect(newLinks).toEqual([])
      expect(domains).toMatchObject([{ hostname: "go.acme.com", importedClicks: 3335 }])
      expect(report.domains).toMatchObject([{ activeLinks: 0, rootClicks: 3335 }])
    })

    it("should keep a root URL when Dub returns one", () => {
      const { domains, report } = plan([
        createDubLink({ domain: "go.acme.com", key: "_root", url: "https://acme.com" }),
      ])

      expect(domains).toMatchObject([{ rootUrl: "https://acme.com" }])
      expect(report.domainsWithoutRootUrl).toEqual([])
    })

    it("should list a domain whose root URL Dub leaves empty", () => {
      const { report } = plan([createDubLink({ domain: "go.acme.com", key: "_root", url: "" })])

      expect(report.domainsWithoutRootUrl).toEqual(["go.acme.com"])
    })

    it("should bring over tags that no link uses", () => {
      const { tags } = plan([], emptyState, { tags: [{ name: "unused" }] })

      expect(tags).toEqual(["unused"])
    })

    it("should allow the same slug on two domains", () => {
      const { newLinks, report } = plan(
        [
          createDubLink({ domain: "go.acme.com", key: "pricing" }),
          createDubLink({ domain: "r.acme.com", key: "pricing" }),
        ],
        emptyState,
        { domains: [{ slug: "go.acme.com" }, { slug: "r.acme.com" }] },
      )

      expect(newLinks).toHaveLength(2)
      expect(report.collisions).toEqual([])
    })
  })

  describe("skipped domains", () => {
    it("should skip a domain the workspace does not own and report its totals", () => {
      const { domains, newLinks, report } = plan([
        createDubLink({ domain: "git.new", key: "wend", clicks: 100 }),
        createDubLink({ domain: "git.new", key: "docs", clicks: 42 }),
      ])

      expect(newLinks).toEqual([])
      expect(domains.map(domain => domain.hostname)).toEqual(["go.acme.com"])
      expect(report.skippedDomains).toEqual([
        {
          hostname: "git.new",
          reason: "The Dub workspace does not own this domain.",
          links: 2,
          clicks: 142,
        },
      ])
    })

    it("should skip a domain that another Wend workspace holds", () => {
      const state = { ...emptyState, domains: [{ ...ownDomain, workspaceId: OTHER_WORKSPACE_ID }] }

      const { domains, newLinks, report } = plan(
        [createDubLink({ domain: "go.acme.com", key: "pricing" })],
        state,
      )

      expect(domains).toEqual([])
      expect(newLinks).toEqual([])
      expect(report.skippedDomains).toMatchObject([
        { hostname: "go.acme.com", reason: "Another Wend workspace holds this hostname." },
      ])
    })

    it("should skip a shared domain", () => {
      const state = {
        ...emptyState,
        domains: [{ ...ownDomain, workspaceId: null, shared: true }],
      }

      const { domains } = plan([], state)

      expect(domains).toEqual([])
    })

    it("should skip the dashboard's own hostname", () => {
      const { domains, report } = planImport({
        snapshot: createSnapshot([]),
        state: emptyState,
        workspaceId: WORKSPACE_ID,
        dashboardHostname: "go.acme.com",
      })

      expect(domains).toEqual([])
      expect(report.skippedDomains).toMatchObject([
        { reason: "This hostname serves the dashboard." },
      ])
    })

    it("should skip a domain that is not a public hostname", () => {
      const { report } = plan([], emptyState, { domains: [{ slug: "localhost" }] })

      expect(report.skippedDomains).toMatchObject([{ reason: "This is not a public hostname." }])
    })
  })

  describe("collisions", () => {
    it("should keep the busiest link when Dub holds slugs that differ by case", () => {
      const { newLinks, report } = plan([
        createDubLink({ id: "link_1", domain: "go.acme.com", key: "Pricing", clicks: 5 }),
        createDubLink({ id: "link_2", domain: "go.acme.com", key: "pricing", clicks: 90 }),
      ])

      expect(newLinks).toMatchObject([{ slug: "pricing", importedClicks: 90 }])
      expect(report.collisions).toEqual([
        {
          shortLink: "go.acme.com/Pricing",
          clicks: 5,
          reason: "Dub holds another link with this slug in a different case.",
        },
      ])
    })

    it("should report a slug that Wend holds with another destination", () => {
      const state = {
        ...emptyState,
        domains: [ownDomain],
        links: [{ ...existingLink, destination: "https://acme.com/other" }],
      }

      const { clickUpdates, newLinks, report } = plan(
        [createDubLink({ domain: "go.acme.com", key: "Pricing", clicks: 90 })],
        state,
      )

      expect(newLinks).toEqual([])
      expect(clickUpdates).toEqual([])
      expect(report.collisions).toEqual([
        {
          shortLink: "go.acme.com/Pricing",
          clicks: 90,
          reason: "A Wend link holds this slug with another destination.",
        },
      ])
    })

    it("should leave a blocked link alone", () => {
      const state = {
        ...emptyState,
        domains: [ownDomain],
        links: [{ ...existingLink, status: "blocked" }],
      }

      const { clickUpdates, report } = plan(
        [createDubLink({ domain: "go.acme.com", key: "pricing", clicks: 90 })],
        state,
      )

      expect(clickUpdates).toEqual([])
      expect(report.collisions).toMatchObject([{ reason: "A blocked Wend link holds this slug." }])
    })

    it("should not update another workspace's link", () => {
      const state = {
        ...emptyState,
        domains: [ownDomain],
        links: [{ ...existingLink, workspaceId: OTHER_WORKSPACE_ID }],
      }

      const { clickUpdates, report } = plan(
        [createDubLink({ domain: "go.acme.com", key: "pricing", clicks: 90 })],
        state,
      )

      expect(clickUpdates).toEqual([])
      expect(report.collisions).toMatchObject([
        { reason: "Another workspace's link holds this slug." },
      ])
    })
  })

  describe("validation", () => {
    it("should report a slug the link endpoints refuse", () => {
      const { newLinks, report } = plan([
        createDubLink({ domain: "go.acme.com", key: "sale@2026", clicks: 3 }),
      ])

      expect(newLinks).toEqual([])
      expect(report.invalid).toMatchObject([{ shortLink: "go.acme.com/sale@2026", clicks: 3 }])
    })

    it("should report a `.well-known` slug", () => {
      const { report } = plan([
        createDubLink({ domain: "go.acme.com", key: ".well-known/acme-challenge" }),
      ])

      expect(report.invalid).toHaveLength(1)
    })

    it("should report a destination with another protocol", () => {
      const { report } = plan([
        createDubLink({ domain: "go.acme.com", key: "app", url: "acme://open" }),
      ])

      expect(report.invalid).toMatchObject([{ shortLink: "go.acme.com/app" }])
    })

    it("should report a destination that holds credentials", () => {
      const { report } = plan([
        createDubLink({ domain: "go.acme.com", key: "bank", url: "https://bank.com@evil.com" }),
      ])

      expect(report.invalid).toMatchObject([{ shortLink: "go.acme.com/bank" }])
    })

    it("should report a title that is too long", () => {
      const { report } = plan([
        createDubLink({ domain: "go.acme.com", key: "long", title: "a".repeat(201) }),
      ])

      expect(report.invalid).toMatchObject([{ shortLink: "go.acme.com/long" }])
    })

    it("should report a tag name that is too long", () => {
      const { report } = plan([], emptyState, { tags: [{ name: "a".repeat(51) }] })

      expect(report.invalid).toHaveLength(1)
    })

    it("should repair a destination with one slash and report it", () => {
      const { newLinks, report } = plan([
        createDubLink({ domain: "go.acme.com", key: "ship", url: "https:/acme.com?via=piotr" }),
      ])

      expect(newLinks).toMatchObject([{ destination: "https://acme.com/?via=piotr" }])
      expect(report.repaired).toEqual(["go.acme.com/ship"])
    })

    it("should list a repaired link only when it passes validation", () => {
      const { report } = plan([
        createDubLink({ domain: "go.acme.com", key: "sale@2026", url: "https:/acme.com" }),
      ])

      expect(report.invalid).toHaveLength(1)
      expect(report.repaired).toEqual([])
    })

    it("should report a click total above the integer range", () => {
      const { newLinks, report } = plan([
        createDubLink({ domain: "go.acme.com", key: "viral", clicks: 2_147_483_648 }),
      ])

      expect(newLinks).toEqual([])
      expect(report.invalid).toMatchObject([
        { shortLink: "go.acme.com/viral", clicks: 2_147_483_648 },
      ])
    })

    it("should accept the largest click total an integer holds", () => {
      const { newLinks } = plan([
        createDubLink({ domain: "go.acme.com", key: "viral", clicks: 2_147_483_647 }),
      ])

      expect(newLinks).toHaveLength(1)
    })

    it("should report root clicks above the integer range and keep the domain", () => {
      const { domains, report } = plan([
        createDubLink({ domain: "go.acme.com", key: "_root", url: "", clicks: 2_147_483_648 }),
      ])

      expect(domains).toMatchObject([{ importedClicks: null }])
      expect(report.invalid).toMatchObject([{ shortLink: "go.acme.com/_root" }])
    })

    it("should report a created date that is not a date", () => {
      const { newLinks, report } = plan([
        createDubLink({ domain: "go.acme.com", key: "odd", createdAt: "last Tuesday" }),
      ])

      expect(newLinks).toEqual([])
      expect(report.invalid).toMatchObject([{ shortLink: "go.acme.com/odd" }])
    })

    it("should treat an empty title as no title", () => {
      const { newLinks } = plan([createDubLink({ domain: "go.acme.com", key: "bare", title: "" })])

      expect(newLinks).toMatchObject([{ title: null }])
    })
  })

  describe("reports", () => {
    it("should import an archived link as archived and list it", () => {
      const { newLinks, report } = plan([
        createDubLink({ domain: "go.acme.com", key: "old", archived: true, clicks: 146 }),
      ])

      expect(newLinks).toMatchObject([{ status: "archived" }])
      expect(report.archived).toEqual([
        {
          shortLink: "go.acme.com/old",
          clicks: 146,
          reason: "Archived on Dub, where it keeps redirecting.",
        },
      ])
      expect(report.domains).toMatchObject([{ activeLinks: 0, archivedLinks: 1 }])
    })

    it("should import a disabled link as archived", () => {
      const { newLinks } = plan([
        createDubLink({
          domain: "go.acme.com",
          key: "off",
          archived: false,
          disabledAt: "2026-02-01T10:00:00.000Z",
        }),
      ])

      expect(newLinks).toMatchObject([{ status: "archived" }])
    })

    it("should list links that use features Wend lacks", () => {
      const { report } = plan([
        createDubLink({ domain: "go.acme.com", key: "c", geo: { PL: "https://acme.pl" } }),
        createDubLink({ domain: "go.acme.com", key: "d", android: "https://play.acme.com" }),
      ])

      expect(report.unsupported).toEqual({
        geoTargeting: ["go.acme.com/c"],
        deviceTargeting: ["go.acme.com/d"],
      })
    })

    it("should import a password-protected link as archived", () => {
      const { newLinks, report } = plan([
        createDubLink({ domain: "go.acme.com", key: "private", password: "hunter2", clicks: 8 }),
      ])

      expect(newLinks).toMatchObject([{ status: "archived" }])
      expect(report.archived).toEqual([
        {
          shortLink: "go.acme.com/private",
          clicks: 8,
          reason: "Protected by a password on Dub, which Wend lacks.",
        },
      ])
      expect(report.domains).toMatchObject([{ activeLinks: 0, archivedLinks: 1 }])
    })

    it("should import an expired link as archived", () => {
      const { newLinks, report } = plan([
        createDubLink({
          domain: "go.acme.com",
          key: "sale",
          expiresAt: "2025-01-01T00:00:00.000Z",
        }),
      ])

      expect(newLinks).toMatchObject([{ status: "archived" }])
      expect(report.archived).toMatchObject([
        { reason: "Has an expiry date on Dub, which Wend lacks." },
      ])
    })

    it("should import a link that expires in the future as archived", () => {
      const { newLinks } = plan([
        createDubLink({
          domain: "go.acme.com",
          key: "sale",
          expiresAt: "2099-01-01T00:00:00.000Z",
        }),
      ])

      expect(newLinks).toMatchObject([{ status: "archived" }])
    })

    it("should never put a destination or password in the report", () => {
      const { report } = plan([
        createDubLink({
          domain: "go.acme.com",
          key: "secret",
          url: "https://acme.com/private-offer",
          password: "hunter2",
          archived: true,
        }),
      ])

      const text = JSON.stringify(report)

      expect(text).not.toContain("private-offer")
      expect(text).not.toContain("hunter2")
    })
  })

  describe("reruns", () => {
    it("should change nothing when the totals still match", () => {
      const state = { ...emptyState, domains: [ownDomain], links: [existingLink] }

      const { clickUpdates, newLinks, report } = plan(
        [createDubLink({ domain: "go.acme.com", key: "pricing", clicks: 40 })],
        state,
      )

      expect(newLinks).toEqual([])
      expect(clickUpdates).toEqual([])
      expect(report.links).toEqual({ create: 0, updateClicks: 0, unchanged: 1 })
    })

    it("should replace a total that grew, and never add to it", () => {
      const state = { ...emptyState, domains: [ownDomain], links: [existingLink] }

      const { clickUpdates } = plan(
        [createDubLink({ domain: "go.acme.com", key: "pricing", clicks: 55 })],
        state,
      )

      expect(clickUpdates).toEqual([{ id: existingLink.id, importedClicks: 55 }])
    })

    it("should match an existing link whatever the case of its slug", () => {
      const state = { ...emptyState, domains: [ownDomain], links: [existingLink] }

      const { newLinks, report } = plan(
        [createDubLink({ domain: "go.acme.com", key: "PRICING", clicks: 40 })],
        state,
      )

      expect(newLinks).toEqual([])
      expect(report.links.unchanged).toBe(1)
    })

    it("should keep a root URL set in Wend", () => {
      const state = {
        ...emptyState,
        domains: [{ ...ownDomain, rootUrl: "https://acme.com/home" }],
      }

      const { domains, report } = plan(
        [createDubLink({ domain: "go.acme.com", key: "_root", url: "https://acme.com/dub" })],
        state,
      )

      expect(domains).toMatchObject([{ rootUrl: "https://acme.com/home" }])
      expect(report.domainsWithoutRootUrl).toEqual([])
    })

    it("should not create a tag the workspace already has", () => {
      const { tags } = plan(
        [createDubLink({ domain: "go.acme.com", key: "a", tags: [{ name: "launch" }] })],
        { ...emptyState, tags: [{ id: "tag_1", name: "launch" }] },
      )

      expect(tags).toEqual([])
    })
  })

  describe("edge cases", () => {
    it("should leave root clicks unknown when Dub returns no root link", () => {
      const { domains, report } = plan([])

      expect(domains).toMatchObject([{ importedClicks: null }])
      expect(report.domains).toMatchObject([{ rootClicks: null }])
    })

    it("should compare a domain with no links", () => {
      const { report } = plan([])

      expect(report.dubRows).toBe(0)
      expect(report.links).toEqual({ create: 0, updateClicks: 0, unchanged: 0 })
    })

    it("should treat every held hostname as blocked in a preview with no workspace", () => {
      const { report } = planImport({
        snapshot: createSnapshot([]),
        state: { ...emptyState, domains: [ownDomain] },
        workspaceId: null,
      })

      expect(report.skippedDomains).toHaveLength(1)
    })
  })
})
