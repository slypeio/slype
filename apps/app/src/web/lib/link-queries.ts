import { keepPreviousData, type QueryClient, useQueryClient } from "@tanstack/react-query"
import { orpc } from "~/web/lib/api"
import { isForbidden, isRecordMissing } from "~/web/lib/errors"
import type { LinkFilters } from "~/web/lib/links"

const PAGE_SIZE = 50

// Long enough that a hover and the click after it share one request.
const PREFETCH_STALE_MS = 10_000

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

/**
 * Warms the list a route is about to show. The list's own `staleTime` of 0 would refetch on every
 * hover, so this one waits a moment. The mounted list still refetches once in the background.
 */
export function prefetchLinks(queryClient: QueryClient, workspaceId: string, filters: LinkFilters) {
  void queryClient.prefetchInfiniteQuery({
    ...linksQuery(workspaceId, filters),
    staleTime: PREFETCH_STALE_MS,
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

/**
 * Reloads links and tags when the API refused a write because a row changed or left, so the screen
 * stops showing it. Answers whether that was the reason.
 */
export function useRefreshStaleRows() {
  const invalidate = useInvalidateLinks()

  return async (error: unknown) => {
    const isStale = isForbidden(error) || isRecordMissing(error)

    if (isStale) {
      await invalidate()
    }

    return isStale
  }
}
