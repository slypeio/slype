import { createFileRoute, redirect } from "@tanstack/react-router"

/** Domains left settings for their own page, so an old bookmark still lands there. */
export const Route = createFileRoute("/_authed/_dashboard/settings/domains/$domainId")({
  beforeLoad: ({ params: { domainId } }) => {
    throw redirect({ to: "/domains/$domainId", params: { domainId }, replace: true })
  },
})
