import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query"
import { isRetryable, isSessionExpired } from "~/web/lib/errors"
import { getSignInUrl } from "~/web/lib/safe-redirect"

/** A full load drops every cached answer, so nothing from the old session stays on screen. */
function handleError(error: unknown) {
  if (isSessionExpired(error)) {
    location.assign(getSignInUrl(`${location.pathname}${location.search}${location.hash}`))
  }
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: handleError }),
  mutationCache: new MutationCache({ onError: handleError }),
  defaultOptions: {
    queries: { staleTime: 30_000, retry: isRetryable },
  },
})
