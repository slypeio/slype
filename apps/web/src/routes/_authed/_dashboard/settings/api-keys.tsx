import { createFileRoute, redirect } from "@tanstack/react-router"

export const Route = createFileRoute("/_authed/_dashboard/settings/api-keys")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/integrations", replace: true })
  },
})
