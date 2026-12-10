import { describe, expect, it } from "bun:test"
import { LINK_NOTES_MAX_LENGTH } from "@slype/core/links"
import {
  type DomainItem,
  editLinkFormSchema,
  findLinkStatusNote,
  formatLinkCount,
  getDefaultDomainId,
  getDestinationLabel,
  getDomainOptions,
  getKnownFilters,
  hasNoLinkDomain,
  getTableFilters,
  getKnownTagIds,
  getLinkFormValues,
  getLinkLabel,
  getLinkLimits,
  getLinkUpdateInput,
  getNewLinkInput,
  getShortUrl,
  hasLinkFilters,
  hasUnreadablePage,
  isDomainPending,
  type LinkFormValues,
  type LinkItem,
  newLinkFormSchema,
  parseLinkSearch,
  sortTags,
  type TagItem,
} from "~/lib/links"

const ID = "019a0000-0000-7000-8000-000000000001"
const OTHER_ID = "019a0000-0000-7000-8000-000000000002"

const link = {
  id: ID,
  domainId: OTHER_ID,
  hostname: "go.acme.com",
  slug: "launch",
  destination: "https://acme.com/",
  notes: "For the newsletter",
  status: "active",
  isSharedDomain: false,
  tags: [{ id: OTHER_ID, name: "launch" }],
} as LinkItem

const values: LinkFormValues = {
  domainId: OTHER_ID,
  slug: "",
  destination: "https://acme.com/",
  notes: "",
  tagIds: [],
}

const SHARED_ID = "019a0000-0000-7000-8000-0000000000aa"

function createDomain(id: string, verificationStatus: DomainItem["verificationStatus"]) {
  return { id, verificationStatus } as DomainItem
}

describe("parseLinkSearch", () => {
  it("should keep valid filters", () => {
    const filters = { search: "pricing", domainId: ID, tagId: OTHER_ID, status: "archived" }

    expect(parseLinkSearch(filters)).toEqual(filters as never)
  })

  it("should drop values that cannot be filters", () => {
    const filters = parseLinkSearch({ domainId: "nope", tagId: 4, status: "deleted", search: " " })

    expect(hasLinkFilters(filters)).toBe(false)
  })

  it("should ignore unknown keys", () => {
    expect(parseLinkSearch({ view: "grid" })).toEqual({} as never)
  })

  it("should read a sort the list offers and drop any other", () => {
    expect(parseLinkSearch({ sort: "clicks", order: "asc" })).toEqual({
      sort: "clicks",
      order: "asc",
    })
    expect(parseLinkSearch({ sort: "destination", order: "up" })).toEqual({} as never)
  })

  it("should read a later page, from a number or the URL's text", () => {
    expect(parseLinkSearch({ page: 3 }).page).toBe(3)
    expect(parseLinkSearch({ page: "4" }).page).toBe(4)
  })

  it("should drop page 1 and a page it cannot read", () => {
    for (const page of [1, 0, -2, 2.5, "abc", 2_000_000]) {
      expect(parseLinkSearch({ page }).page).toBeUndefined()
    }
  })
})

describe("hasUnreadablePage", () => {
  it("should flag a page the list dropped", () => {
    const raw = { page: 1 }

    expect(hasUnreadablePage(raw, parseLinkSearch(raw))).toBe(true)
  })

  it("should pass a readable page and a URL with none", () => {
    expect(hasUnreadablePage({ page: 2 }, parseLinkSearch({ page: 2 }))).toBe(false)
    expect(hasUnreadablePage({}, parseLinkSearch({}))).toBe(false)
  })
})

describe("getKnownFilters", () => {
  const domains = [createDomain(ID, "verified")]
  const tags = [{ id: OTHER_ID } as TagItem]

  it("should keep filters this workspace has", () => {
    const filters = { domainId: ID, tagId: OTHER_ID, status: "active" as const }

    expect(getKnownFilters(filters, domains, tags)).toEqual(filters)
  })

  it("should drop filters another workspace left in the URL", () => {
    const filters = getKnownFilters({ domainId: OTHER_ID, tagId: ID }, domains, tags)

    expect(hasLinkFilters(filters)).toBe(false)
  })

  it("should keep filters while the lists load", () => {
    const filters = { domainId: ID, tagId: OTHER_ID }

    expect(getKnownFilters(filters, undefined, undefined)).toEqual(filters)
  })
})

describe("getTableFilters", () => {
  it("should hold each filter as a list of one", () => {
    expect(getTableFilters({ domainId: ID, status: "active" })).toEqual({
      domainId: [ID],
      tagId: [],
      status: ["active"],
    })
  })

  it("should leave out a domain another workspace left in the URL", () => {
    const filters = getKnownFilters(
      { domainId: OTHER_ID, tagId: OTHER_ID },
      [],
      [{ id: OTHER_ID } as TagItem],
    )

    expect(getTableFilters(filters)).toEqual({ domainId: [], tagId: [OTHER_ID], status: [] })
  })
})

describe("hasLinkFilters", () => {
  it("should be false with no filters", () => {
    expect(hasLinkFilters({})).toBe(false)
  })

  it("should be true with any one filter", () => {
    expect(hasLinkFilters({ status: "blocked" })).toBe(true)
  })
})

describe("getLinkLabel and getShortUrl", () => {
  it("should leave the scheme out of the label and use HTTPS in the URL", () => {
    expect(getLinkLabel(link)).toBe("go.acme.com/launch")
    expect(getShortUrl(link)).toBe("https://go.acme.com/launch")
  })
})

describe("formatLinkCount", () => {
  it("should use the singular for one link", () => {
    expect(formatLinkCount(1)).toBe("1 link")
    expect(formatLinkCount(1228)).toBe("1,228 links")
  })
})

describe("getLinkLimits", () => {
  it("should allow everything on an active link", () => {
    expect(Object.values(getLinkLimits(link)).filter(Boolean)).toEqual([])
  })

  it("should allow everything on an archived link", () => {
    const limits = getLinkLimits({ status: "archived", isSharedDomain: false })

    expect(Object.values(limits).filter(Boolean)).toEqual([])
  })

  it("should refuse every action on a blocked link", () => {
    const limits = getLinkLimits({ status: "blocked", isSharedDomain: false })

    expect(Object.values(limits).every(Boolean)).toBe(true)
  })

  it("should keep the slug and allow archiving on a shared domain", () => {
    const limits = getLinkLimits({ status: "active", isSharedDomain: true })

    expect(limits.slug).toBeString()
    expect(limits.delete).toContain("Archive the link instead")
    expect(limits.edit).toBeUndefined()
    expect(limits.archive).toBeUndefined()
  })
})

describe("findLinkStatusNote", () => {
  it("should say nothing for an active link", () => {
    expect(findLinkStatusNote("active")).toBeUndefined()
  })

  it("should say what a visitor gets otherwise", () => {
    expect(findLinkStatusNote("archived")).toContain("404")
    expect(findLinkStatusNote("blocked")).toContain("410")
  })
})

describe("getDefaultDomainId", () => {
  const domains = [createDomain(ID, "pending"), createDomain(OTHER_ID, "verified")]

  it("should prefer the first verified domain", () => {
    expect(getDefaultDomainId(domains)).toBe(OTHER_ID)
  })

  it("should prefer the filtered domain", () => {
    expect(getDefaultDomainId(domains, ID)).toBe(ID)
  })

  it("should ignore a filter that matches no domain", () => {
    expect(getDefaultDomainId(domains, "gone")).toBe(OTHER_ID)
  })

  it("should fall back to a pending domain", () => {
    expect(getDefaultDomainId([createDomain(ID, "pending")])).toBe(ID)
  })

  it("should be empty with no domains", () => {
    expect(getDefaultDomainId([])).toBe("")
  })

  it("should start on a shared domain when the workspace has none of its own", () => {
    expect(getDefaultDomainId([createDomain(SHARED_ID, "verified")])).toBe(SHARED_ID)
  })

  it("should prefer the workspace's verified domain to a shared one", () => {
    const choices = [createDomain(OTHER_ID, "verified"), createDomain(SHARED_ID, "verified")]

    expect(getDefaultDomainId(choices)).toBe(OTHER_ID)
  })

  it("should prefer a shared domain to the workspace's pending one", () => {
    const choices = [createDomain(ID, "pending"), createDomain(SHARED_ID, "verified")]

    expect(getDefaultDomainId(choices)).toBe(SHARED_ID)
  })
})

describe("hasNoLinkDomain", () => {
  it("should be true with no domains at all", () => {
    expect(hasNoLinkDomain([])).toBe(true)
  })

  it("should be false when the only domain is a shared one", () => {
    expect(hasNoLinkDomain([createDomain(SHARED_ID, "verified")])).toBe(false)
  })

  it("should be false before the list loads", () => {
    expect(hasNoLinkDomain(undefined)).toBe(false)
  })
})

describe("getDomainOptions", () => {
  const domains = [{ id: ID, hostname: "docs.acme.com" } as DomainItem]

  it("should map IDs to hostnames", () => {
    expect(getDomainOptions(domains)).toEqual({ [ID]: "docs.acme.com" })
  })

  it("should add the domain of a link on a shared domain", () => {
    expect(getDomainOptions(domains, link)).toEqual({
      [ID]: "docs.acme.com",
      [OTHER_ID]: "go.acme.com",
    })
  })
})

describe("isDomainPending", () => {
  const domains = [createDomain(ID, "pending"), createDomain(OTHER_ID, "verified")]

  it("should read the domain's status", () => {
    expect(isDomainPending(domains, ID)).toBe(true)
    expect(isDomainPending(domains, OTHER_ID)).toBe(false)
  })

  it("should be false for an unknown domain", () => {
    expect(isDomainPending(domains, "gone")).toBe(false)
  })
})

describe("link form schemas", () => {
  it("should let a new link leave the slug empty", () => {
    expect(newLinkFormSchema.safeParse(values).success).toBe(true)
  })

  it("should make an edit keep a slug", () => {
    expect(editLinkFormSchema.safeParse(values).success).toBe(false)
  })

  it("should refuse a destination with no scheme", () => {
    const result = newLinkFormSchema.safeParse({ ...values, destination: "acme.com" })

    expect(result.error?.issues[0]?.message).toContain("https://")
  })

  it("should refuse a missing domain", () => {
    const result = newLinkFormSchema.safeParse({ ...values, domainId: "" })

    expect(result.error?.issues[0]?.message).toBe("Pick a domain.")
  })

  it("should refuse a slug the server would refuse", () => {
    expect(newLinkFormSchema.safeParse({ ...values, slug: ".well-known/x" }).success).toBe(false)
    expect(newLinkFormSchema.safeParse({ ...values, slug: "a//b" }).success).toBe(false)
  })

  it("should refuse notes past the limit the server keeps", () => {
    const notes = "a".repeat(LINK_NOTES_MAX_LENGTH + 1)
    const result = newLinkFormSchema.safeParse({ ...values, notes })

    expect(result.error?.issues[0]?.message).toBe("Use at most 2,000 characters.")
  })

  it("should accept notes at the limit", () => {
    const notes = "a".repeat(LINK_NOTES_MAX_LENGTH)

    expect(newLinkFormSchema.safeParse({ ...values, notes }).success).toBe(true)
  })
})

describe("sortTags", () => {
  function createTag(name: string, linkCount: number, day: number) {
    return { name, linkCount, createdAt: new Date(Date.UTC(2026, 0, day)) } as TagItem
  }

  const tags = [createTag("beta", 2, 3), createTag("alpha", 2, 1), createTag("gamma", 5, 2)]

  function getNames(sort: Parameters<typeof sortTags>[1]) {
    return sortTags(tags, sort).map(tag => tag.name)
  }

  it("should sort by name, link count or creation date", () => {
    expect(getNames({ id: "tag", desc: false })).toEqual(["alpha", "beta", "gamma"])
    expect(getNames({ id: "createdAt", desc: true })).toEqual(["beta", "gamma", "alpha"])
  })

  it("should break a tie by name, A to Z, in either direction", () => {
    expect(getNames({ id: "links", desc: true })).toEqual(["gamma", "alpha", "beta"])
    expect(getNames({ id: "links", desc: false })).toEqual(["alpha", "beta", "gamma"])
  })

  it("should keep the API's order for no sort or a column it does not know", () => {
    expect(getNames(undefined)).toEqual(["beta", "alpha", "gamma"])
    expect(getNames({ id: "color", desc: false })).toEqual(["beta", "alpha", "gamma"])
  })
})

describe("getKnownTagIds", () => {
  it("should leave out a deleted tag", () => {
    expect(getKnownTagIds([ID, OTHER_ID], [{ id: ID } as TagItem])).toEqual([ID])
  })

  it("should keep every tag before the tags load", () => {
    expect(getKnownTagIds([ID], undefined)).toEqual([ID])
  })
})

describe("getNewLinkInput", () => {
  it("should leave an empty slug for the server to generate", () => {
    expect(getNewLinkInput(values).slug).toBeUndefined()
  })

  it("should turn blank text into null", () => {
    const input = getNewLinkInput({ ...values, notes: "  " })

    expect(input.notes).toBeNull()
  })

  it("should trim text", () => {
    expect(getNewLinkInput({ ...values, notes: " Launch " }).notes).toBe("Launch")
  })
})

describe("getLinkFormValues and getLinkUpdateInput", () => {
  it("should fill the form from a link", () => {
    expect(getLinkFormValues(link)).toEqual({
      domainId: OTHER_ID,
      slug: "launch",
      destination: "https://acme.com/",
      notes: "For the newsletter",
      tagIds: [OTHER_ID],
    })
  })

  it("should leave an unchanged slug out of the update", () => {
    expect(getLinkUpdateInput(link, getLinkFormValues(link)).slug).toBeUndefined()
  })

  it("should send a changed slug", () => {
    const input = getLinkUpdateInput(link, { ...getLinkFormValues(link), slug: "renamed" })

    expect(input.slug).toBe("renamed")
  })

  it("should clear a note the user emptied", () => {
    const input = getLinkUpdateInput(link, { ...getLinkFormValues(link), notes: "" })

    expect(input.notes).toBeNull()
  })
})

describe("getDestinationLabel", () => {
  it("should drop the scheme", () => {
    expect(getDestinationLabel("http://acme.com/launch")).toBe("acme.com/launch")
  })

  it("should keep the query and the fragment", () => {
    expect(getDestinationLabel("https://acme.com/launch?ref=1#top")).toBe(
      "acme.com/launch?ref=1#top",
    )
    expect(getDestinationLabel("https://acme.com/?ref=1")).toBe("acme.com/?ref=1")
  })

  it("should drop a leading www", () => {
    expect(getDestinationLabel("https://www.acme.com/launch")).toBe("acme.com/launch")
  })

  it("should drop the slash of a bare site", () => {
    expect(getDestinationLabel("https://acme.com/")).toBe("acme.com")
  })

  it("should keep a port", () => {
    expect(getDestinationLabel("https://acme.com:8443/a")).toBe("acme.com:8443/a")
  })

  it("should return a value that is not a URL as it is", () => {
    expect(getDestinationLabel("not a url")).toBe("not a url")
  })
})
