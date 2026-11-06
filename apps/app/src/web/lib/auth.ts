import { getErrorMessage } from "@dirstack/utils"
import { queryOptions, useQuery } from "@tanstack/react-query"
import { createAuthClient } from "better-auth/react"
import { useEffect, useRef } from "react"
import { toast } from "sonner"
import { getSignInUrl } from "~/web/lib/safe-redirect"

// No base URL: the client calls `/api/auth` on the dashboard's own origin.
export const authClient = createAuthClient()

/**
 * The signed-in session, or null. Another tab can change the session cookie at any time, so the
 * answer is always stale and every focus asks again. A failed lookup throws instead of reading as
 * signed out, so a restarting API never sends a signed-in user to the sign-in page.
 */
export const sessionQuery = queryOptions({
  queryKey: ["session"],
  staleTime: 0,
  queryFn: async () => {
    const { data, error } = await authClient.getSession()

    if (error) {
      throw new Error(error.message ?? "Couldn't load your session.")
    }

    return data
  },
})

/**
 * Reloads the page when the session stops matching the user this tab opened with, because another
 * tab signed out or signed in as someone else. A full load drops every cached answer, and the
 * route guards then pick the right page.
 */
export function useReloadOnUserChange() {
  const { data: session } = useQuery(sessionQuery)
  const userId = session?.user.id
  const openedWithUserId = useRef(userId)

  useEffect(() => {
    if (session !== undefined && userId !== openedWithUserId.current) {
      location.assign("/")
    }
  }, [session, userId])
}

/**
 * Signs out, then does a full load, so nothing from the old session stays in memory. Signing back
 * in returns to `returnPath`.
 */
export async function signOut(returnPath = "/") {
  const { error } = await authClient.signOut()

  if (error) {
    toast.error(getErrorMessage(error))
    return
  }

  location.assign(getSignInUrl(returnPath))
}
