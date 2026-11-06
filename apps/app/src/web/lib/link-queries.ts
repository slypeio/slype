import { keepPreviousData, type QueryClient, useQueryClient } from "@tanstack/react-query"
import { orpc } from "~/web/lib/api"
import type { LinkFilters } from "~/web/lib/links"

const PAGE_SIZE = 50

/** The link list, one page at a time. The last page stays on screen while the next filter loads. */
export function linksQuery(workspaceId: string, filters: LinkFilters) {
  return orpc.links.list.infiniteOptions({
    input: (cursor: string | undefined) => ({
      workspaceId,
      ...filters,
      cursor,
      limit: PAGE_SIZE,
    }),
    initialPageParam: undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    // Clicks arrive all the time, so coming back to the list always asks for fresh counts.
    staleTime: 0,
  })
}

export function tagsQuery(workspaceId: string) {
  return orpc.tags.list.queryOptions({ input: { workspaceId } })
}

export function domainsQuery(workspaceId: string) {
  return orpc.domains.list.queryOptions({ input: { workspaceId } })
}

/** A link write changes rows and tag counts, and a tag write changes the tags on rows. */
function invalidateLinksAndTags(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.links.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.tags.key() }),
  ])
}

export function useInvalidateLinks() {
  const queryClient = useQueryClient()

  return () => invalidateLinksAndTags(queryClient)
}
