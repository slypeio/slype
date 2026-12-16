import { createFileRoute, redirect } from "@tanstack/react-router"

export const Route = createFileRoute("/_authed/_dashboard/settings/domains/$domainId")({
  beforeLoad: ({ params: { domainId } }) => {
    throw redirect({ to: "/domains/$domainId", params: { domainId }, replace: true })
  },
})
