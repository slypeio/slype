import { createFileRoute, Navigate, Outlet, redirect, useLocation } from "@tanstack/react-router"
import { RailBottom, RailTop, Shell } from "@underpin/ui/shell"
import { SidebarNav } from "~/components/layout/sidebar-nav"
import { UpdateLink } from "~/components/layout/update-link"
import { UserMenu } from "~/components/layout/user-menu"
import { WorkspaceMenu } from "~/components/layout/workspace-menu"
import { useCurrentWorkspace } from "~/lib/workspaces"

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
  const { href } = useLocation()

  // A refetch finds no workspace when the user was removed from the last one.
  if (!workspace) {
    return <Navigate to="/onboarding" />
  }

  return (
    <Shell
      top={
        <RailTop aria-label="Current workspace">
          <WorkspaceMenu />
        </RailTop>
      }
      nav={<SidebarNav />}
      footer={
        <RailBottom aria-label="Account">
          <UpdateLink />
          <UserMenu />
        </RailBottom>
      }
      header={<WorkspaceMenu />}
      navigationKey={href}
    >
      {/* The key resets a page's local state when the workspace changes under it. */}
      <Outlet key={workspace.id} />
    </Shell>
  )
}
