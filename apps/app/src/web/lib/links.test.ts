import { describe, expect, it } from "bun:test"
import {
  DEFAULT_WIDEST_CLICKS,
  type DomainItem,
  editLinkFormSchema,
  formatClicks,
  formatLinkCount,
  getDefaultDomainId,
  getDestinationLabel,
  getDomainOptions,
  getKnownFilters,
  getKnownTagIds,
  getLinkFormValues,
  getLinkLabel,
  getLinkLimits,
  getLinkStatusNote,
  getLinkUpdateInput,
  getNewLinkInput,
  getShortUrl,
  getWidestClicks,
  hasLinkFilters,
  isDomainPending,
  type LinkFormValues,
  type LinkItem,
  newLinkFormSchema,
  parseLinkFilters,
  type TagItem,
} from "~/web/lib/links"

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

function createDomain(id: string, verificationStatus: DomainItem["verificationStatus"]) {
  return { id, verificationStatus } as DomainItem
}

describe("parseLinkFilters", () => {
  it("should keep valid filters", () => {
    const filters = { search: "pricing", domainId: ID, tagId: OTHER_ID, status: "archived" }

    expect(parseLinkFilters(filters)).toEqual(filters as never)
  })

  it("should drop values that cannot be filters", () => {
    const filters = parseLinkFilters({ domainId: "nope", tagId: 4, status: "deleted", search: " " })

    expect(hasLinkFilters(filters)).toBe(false)
  })

  it("should ignore unknown keys", () => {
    expect(parseLinkFilters({ page: 2 })).toEqual({} as never)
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

describe("formatClicks and formatLinkCount", () => {
  it("should group thousands", () => {
    expect(formatClicks(182_880)).toBe("182,880")
  })

  it("should show zero", () => {
    expect(formatClicks(0)).toBe("0")
  })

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

describe("getLinkStatusNote", () => {
  it("should say nothing for an active link", () => {
    expect(getLinkStatusNote("active")).toBeUndefined()
  })

  it("should say what a visitor gets otherwise", () => {
    expect(getLinkStatusNote("archived")).toContain("404")
    expect(getLinkStatusNote("blocked")).toContain("410")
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
  it("should drop the scheme, the query and the fragment", () => {
    expect(getDestinationLabel("https://acme.com/launch?ref=1#top")).toBe("acme.com/launch")
    expect(getDestinationLabel("http://acme.com/launch")).toBe("acme.com/launch")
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

describe("getWidestClicks", () => {
  it("should use the longest compact count on the list", () => {
    expect(getWidestClicks([{ clicks: 3 }, { clicks: 123_456 }, { clicks: 618 }])).toBe("123.5K")
  })

  it("should hold the default for a list of short counts", () => {
    expect(getWidestClicks([{ clicks: 3 }, { clicks: 12_345 }])).toBe(DEFAULT_WIDEST_CLICKS)
  })

  it("should hold the default for an empty list", () => {
    expect(getWidestClicks([])).toBe(DEFAULT_WIDEST_CLICKS)
  })

  it("should never get shorter than the current width", () => {
    expect(getWidestClicks([{ clicks: 3 }], "123.5K")).toBe("123.5K")
  })

  it("should grow when a longer count arrives", () => {
    expect(getWidestClicks([{ clicks: 123_456_789 }], "12.3K")).toBe("123.5M")
  })
})
