import { createFileRoute, redirect } from "@tanstack/react-router"

export const Route = createFileRoute("/_authed/_dashboard/settings/domains/")({
  beforeLoad: () => {
    throw redirect({ to: "/domains", replace: true })
  },
})
