import { createFileRoute, redirect } from "@tanstack/react-router"

/** Domains left settings for their own page, so an old bookmark still lands there. */
export const Route = createFileRoute("/_authed/_dashboard/settings/domains/")({
  beforeLoad: () => {
    throw redirect({ to: "/domains", replace: true })
  },
})
