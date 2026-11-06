import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query"
import { isForbidden, isRetryable, isSessionExpired } from "~/web/lib/errors"
import { getSignInUrl } from "~/web/lib/safe-redirect"
import { workspacesQuery } from "~/web/lib/workspaces"

function handleError(error: unknown) {
  // A full load drops every cached answer, so nothing from the old session stays on screen.
  if (isSessionExpired(error)) {
    location.assign(getSignInUrl(`${location.pathname}${location.search}${location.hash}`))
  }

  // Someone changed the caller's role or removed them, so the cached list of roles is out of date.
  // The route guards read it with no observer, so a plain invalidation would skip it.
  if (isForbidden(error)) {
    void queryClient.invalidateQueries({
      queryKey: workspacesQuery.queryKey,
      refetchType: "all",
    })
  }
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: handleError }),
  mutationCache: new MutationCache({ onError: handleError }),
  defaultOptions: {
    queries: { staleTime: 30_000, retry: isRetryable },
  },
})
