import { queryOptions } from "@tanstack/react-query"
import { createAuthClient } from "better-auth/react"

// No base URL: the client calls `/api/auth` on the dashboard's own origin.
export const authClient = createAuthClient()

/**
 * The signed-in session, or null. Sign-in and sign-out clear the cache, so the answer never goes
 * stale on its own. A failed lookup throws instead of reading as signed out, so a restarting API
 * never sends a signed-in user to the sign-in page.
 */
export const sessionQuery = queryOptions({
  queryKey: ["session"],
  staleTime: Number.POSITIVE_INFINITY,
  queryFn: async () => {
    const { data, error } = await authClient.getSession()

    if (error) {
      throw new Error(error.message ?? "Couldn't load your session.")
    }

    return data
  },
})
