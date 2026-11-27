import { createFileRoute, redirect } from "@tanstack/react-router"

export const Route = createFileRoute("/_authed/_dashboard/settings/")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/general", replace: true })
  },
})
