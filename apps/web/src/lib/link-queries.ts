import { keepPreviousData, type QueryClient, useQueryClient } from "@tanstack/react-query"
import { getErrorMessage } from "@underpin/utils"
import { toast } from "sonner"
import { orpc } from "~/lib/api"
import { isForbidden, isRecordMissing } from "~/lib/errors"
import { LINKS_PER_PAGE, type LinkFilters, type LinkPage } from "~/lib/links"

// Long enough that a hover and the click after it share one request.
const PREFETCH_STALE_MS = 10_000

/** One page of the link list. The last page stays on screen, dimmed, while the next one loads. */
export function getLinksQuery(workspaceId: string, filters: LinkFilters, page: number) {
  return orpc.links.list.queryOptions({
    input: { workspaceId, ...filters, page, perPage: LINKS_PER_PAGE },
    // A request with `page` always gets the paged answer, never the deprecated cursor one.
    select: answer => answer as LinkPage,
    placeholderData: keepPreviousData,
    // Clicks arrive all the time, so coming back to the list always asks for fresh counts.
    staleTime: 0,
  })
}

/**
 * Warms the page a route is about to show. The list's own `staleTime` of 0 would refetch on every
 * hover, so this one waits a moment. The mounted list still refetches once in the background.
 */
export function prefetchLinks(
  queryClient: QueryClient,
  workspaceId: string,
  filters: LinkFilters,
  page: number,
) {
  void queryClient.prefetchQuery({
    ...getLinksQuery(workspaceId, filters, page),
    staleTime: PREFETCH_STALE_MS,
  })
}

export function getTagsQuery(workspaceId: string) {
  return orpc.tags.list.queryOptions({ input: { workspaceId } })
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

/**
 * Reports a confirmation that failed in a toast. A row that changed or left also closes the
 * dialog, because its question no longer holds.
 */
export function useConfirmFailure() {
  const refreshStaleRows = useRefreshStaleRows()

  return (error: unknown, close: () => void) => {
    toast.error(getErrorMessage(error))
    void refreshStaleRows(error).then(isStale => isStale && close())
  }
}
