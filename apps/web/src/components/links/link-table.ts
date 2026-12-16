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

const FILTER_KEYS = ["domainId", "tagId", "status"] as const

/** Keep `?search=` for shared links. Ignore filters for domains or tags outside this workspace. */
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
