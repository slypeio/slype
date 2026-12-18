import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import { sessionQuery, useReloadOnUserChange } from "~/lib/auth"
import { workspacesQuery } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed")({
  // A convenience only: every procedure checks the session cookie on the server.
  beforeLoad: async ({ context, location }) => {
    const session = await context.queryClient.query({ ...sessionQuery, staleTime: "static" })

    if (!session) {
      // TanStack reserializes search params. The OAuth signature covers the original bytes.
      const returnPath =
        location.pathname === "/oauth/connect"
          ? location.pathname + window.location.search
          : location.href
      throw redirect({
        to: "/sign-in",
        search: { redirect: returnPath === "/" ? undefined : returnPath },
      })
    }

    const workspaces = await context.queryClient.query({ ...workspacesQuery, staleTime: "static" })

    return { hasWorkspace: workspaces.length > 0 }
  },
  component: AuthedLayout,
})

function AuthedLayout() {
  useReloadOnUserChange()

  return <Outlet />
}
