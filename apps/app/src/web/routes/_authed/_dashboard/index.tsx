import { createFileRoute, redirect } from "@tanstack/react-router"

export const Route = createFileRoute("/_authed/_dashboard/")({
  beforeLoad: () => {
    // Links are what a workspace is for, so there is no separate home page.
    throw redirect({ to: "/links", replace: true })
  },
})
