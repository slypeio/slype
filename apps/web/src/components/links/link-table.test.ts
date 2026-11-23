import { describe, expect, it } from "bun:test"
import { LINK_TABLE_SEARCH } from "~/components/links/link-table"
import { parseLinkSearch } from "~/lib/links"

const ID = "0b9f2a4e-3c1d-4e5f-8a7b-6c5d4e3f2a1b"
const OTHER_ID = "1c0a3b5f-4d2e-4f6a-9b8c-7d6e5f4a3b2c"

describe("LINK_TABLE_SEARCH", () => {
  it("should read an old ?search= link and its filters", () => {
    const state = LINK_TABLE_SEARCH.read(
      parseLinkSearch({ search: "launch", page: 3, domainId: ID, status: "archived" }),
    )

    expect(state).toEqual({
      page: 3,
      perPage: 25,
      sort: undefined,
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

  it("should keep the newest pick, since the API takes one value per filter", () => {
    const params = LINK_TABLE_SEARCH.write({ filters: { domainId: [ID, OTHER_ID] } })

    expect(params.domainId).toBe(OTHER_ID)
  })

  it("should clear a filter the reader removed", () => {
    const params = LINK_TABLE_SEARCH.write({ filters: { status: [] } })

    expect(params).toHaveProperty("status", undefined)
  })
})
