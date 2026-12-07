import { describe, expect, it } from "bun:test"
import { getLinkTableSearch } from "~/components/links/link-table"
import { parseLinkSearch } from "~/lib/links"

const ID = "0b9f2a4e-3c1d-4e5f-8a7b-6c5d4e3f2a1b"
const OTHER_ID = "1c0a3b5f-4d2e-4f6a-9b8c-7d6e5f4a3b2c"

// Before the domains and tags load, every filter in the URL stands.
const LINK_TABLE_SEARCH = getLinkTableSearch(undefined, undefined)

describe("getLinkTableSearch", () => {
  it("should read an old ?search= link and its filters", () => {
    const state = LINK_TABLE_SEARCH.read(
      parseLinkSearch({ search: "launch", page: 3, domainId: ID, status: "archived" }),
    )

    expect(state).toEqual({
      page: 3,
      perPage: 25,
      sort: { id: "createdAt", desc: true },
      search: "launch",
      filters: { domainId: [ID], tagId: [], status: ["archived"] },
    })
  })

  it("should write the search under ?search= and leave page 1 out", () => {
    const params = LINK_TABLE_SEARCH.write({
      page: 1,
      search: "launch",
      filters: { tagId: [ID] },
    })

    expect(params).toMatchObject({ search: "launch", page: undefined, tagId: ID })
    expect(params.query).toBeUndefined()
  })

  it("should write one value per filter, since the API takes one", () => {
    const params = LINK_TABLE_SEARCH.write({ filters: { domainId: [ID, OTHER_ID] } })

    expect(params.domainId).toBe(ID)
  })

  it("should keep the default sort out of the URL and write any other", () => {
    expect(LINK_TABLE_SEARCH.write({ sort: { id: "createdAt", desc: true } })).toMatchObject({
      sort: undefined,
      order: undefined,
    })
    expect(LINK_TABLE_SEARCH.write({ sort: { id: "link", desc: false } })).toMatchObject({
      sort: "link",
      order: "asc",
    })
  })

  it("should read a sort with no order as descending, as the API does", () => {
    const state = LINK_TABLE_SEARCH.read(parseLinkSearch({ sort: "clicks" }))

    expect(state.sort).toEqual({ id: "clicks", desc: true })
  })

  it("should clear a filter the reader removed", () => {
    const params = LINK_TABLE_SEARCH.write({ filters: { status: [] } })

    expect(params).toHaveProperty("status", undefined)
  })

  it("should drop a tag the workspace does not have, so an old link reads as unfiltered", () => {
    const table = getLinkTableSearch(undefined, [])
    const state = table.read(parseLinkSearch({ tagId: ID }))

    expect(state.filters).toEqual({ domainId: [], tagId: [], status: [] })
  })
})
