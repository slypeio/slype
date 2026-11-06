import { createFileRoute, redirect } from "@tanstack/react-router"

export const Route = createFileRoute("/_authed/_dashboard/settings/")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/domains", replace: true })
  },
})
