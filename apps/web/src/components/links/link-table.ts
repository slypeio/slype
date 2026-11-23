import { createDataTableSearch } from "@underpin/ui/data-table-search"
import { LINKS_PER_PAGE, type LinkSearch } from "~/lib/links"

const KEYS = { query: "search" } as const

/** The renamed params, which `useDataTableRoute` takes as its type argument. */
export type LinkTableKeys = typeof KEYS

/** The filters the list takes one value of each, as the API does. */
const FILTER_KEYS = ["domainId", "tagId", "status"] as const

/**
 * The link list's state in the URL. The search keeps its `?search=` name, so links shared before
 * the table took over its state still open the same list. The route reads the params with its own
 * schema, which checks each ID and caps the page at the API's last.
 */
export const LINK_TABLE_SEARCH = createDataTableSearch({
  keys: KEYS,
  perPage: LINKS_PER_PAGE,
  readFilters: (search: LinkSearch) =>
    Object.fromEntries(FILTER_KEYS.map(key => [key, search[key] ? [search[key]] : []])),
  // The newest pick wins, since the API filters by one domain, one tag and one status.
  writeFilters: filters => Object.fromEntries(FILTER_KEYS.map(key => [key, filters[key]?.at(-1)])),
})
