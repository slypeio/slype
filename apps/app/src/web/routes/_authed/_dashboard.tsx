import { createFileRoute, Navigate, Outlet, redirect } from "@tanstack/react-router"
import { RootLayout } from "~/web/components/layout/root-layout"
import { useCurrentWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard")({
  beforeLoad: ({ context }) => {
    if (!context.hasWorkspace) {
      throw redirect({ to: "/onboarding" })
    }
  },
  component: DashboardLayout,
})

function DashboardLayout() {
  const workspace = useCurrentWorkspace()

  // A refetch finds no workspace when the user was removed from the last one.
  if (!workspace) {
    return <Navigate to="/onboarding" />
  }

  return (
    <RootLayout>
      {/* The key resets a page's local state when the workspace changes under it. */}
      <Outlet key={workspace.id} />
    </RootLayout>
  )
}
