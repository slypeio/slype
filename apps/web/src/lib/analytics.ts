import { queryOptions, useQuery } from "@tanstack/react-query"
import { useLocation } from "@tanstack/react-router"
import { identify, track } from "highseat"
import { useEffect } from "react"
import { orpc } from "~/lib/api"
import { sessionQuery } from "~/lib/auth"
import { loadTracker } from "~/lib/tracker"

/**
 * The server decides whether the dashboard is tracked, because every install runs the same image.
 * Its site id cannot change while the page is open, so this observer never refetches.
 */
const instanceQuery = queryOptions({
  ...orpc.instance.get.queryOptions(),
  staleTime: Number.POSITIVE_INFINITY,
})

/**
 * Loads the Highseat tracker for page views and links the visitor to the signed-in user, so the
 * page views join the user's events from the server. With no site set on the server, nothing loads
 * and nothing is sent. Signing out reloads the page, and the empty session then clears the user id.
 */
export function useAnalytics() {
  const connecting = useLocation({
    select: ({ pathname, search }) =>
      pathname === "/oauth/connect" ||
      (typeof search.redirect === "string" && search.redirect.startsWith("/oauth/connect?")),
  })
  const instance = useQuery(instanceQuery)
  const site = connecting ? undefined : instance.data?.highseatSite
  const { data: session, isPending } = useQuery({ ...sessionQuery, enabled: !!site })
  const userId = session?.user.id

  useEffect(() => {
    loadTracker(site)
  }, [site])

  useEffect(() => {
    if (site && !isPending) {
      identify(userId ?? null)
    }
  }, [site, isPending, userId])
}

/**
 * Counts a not-found page. A single-page app shows it without a page load, so the tracker cannot
 * see a 404 status itself.
 */
export function useTrackNotFound() {
  const site = useQuery(instanceQuery).data?.highseatSite

  useEffect(() => {
    if (site) {
      track("404")
    }
  }, [site])
}
