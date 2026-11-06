import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import { sessionQuery, useReloadOnUserChange } from "~/web/lib/auth"
import { workspacesQuery } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed")({
  // A convenience only: every procedure checks the session cookie on the server.
  beforeLoad: async ({ context, location }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery)

    if (!session) {
      throw redirect({
        to: "/sign-in",
        search: { redirect: location.href === "/" ? undefined : location.href },
      })
    }

    const workspaces = await context.queryClient.ensureQueryData(workspacesQuery)

    return { hasWorkspace: workspaces.length > 0 }
  },
  component: AuthedLayout,
})

function AuthedLayout() {
  useReloadOnUserChange()

  return <Outlet />
}
