import { createDataTableSearch } from "@underpin/ui/data-table-search"
import {
  type DomainChoice,
  getKnownFilters,
  getTableFilters,
  LINKS_PER_PAGE,
  type LinkSearch,
  type TagItem,
} from "~/lib/links"

const KEYS = { query: "search" } as const

/** The filters the list takes one value of each, as the API does. */
const FILTER_KEYS = ["domainId", "tagId", "status"] as const

/**
 * The link list's state in the URL. The search keeps its `?search=` name, so links shared before
 * the table took over its state still open the same list. The route reads the params with its own
 * schema, which checks each ID and caps the page at the API's last. A domain or tag this
 * workspace does not have reads as no filter, so an old `?tagId=` never reads as a filtered list.
 */
export function getLinkTableSearch(
  domains: DomainChoice[] | undefined,
  tags: TagItem[] | undefined,
) {
  return createDataTableSearch({
    keys: KEYS,
    perPage: LINKS_PER_PAGE,
    // The API's own order, so the Created column shows its arrow while the URL names no sort.
    sort: { id: "createdAt", desc: true },
    readFilters: (search: LinkSearch) => getTableFilters(getKnownFilters(search, domains, tags)),
    // Each facet picks one value, since the API filters by one domain, one tag and one status.
    writeFilters: filters => Object.fromEntries(FILTER_KEYS.map(key => [key, filters[key]?.[0]])),
  })
}
