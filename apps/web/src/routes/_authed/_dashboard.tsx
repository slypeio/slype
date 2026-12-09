import {
  createFileRoute,
  Link,
  Navigate,
  Outlet,
  redirect,
  useLocation,
} from "@tanstack/react-router"
import { RailBottom, RailBrand, RailTop, Shell } from "@underpin/ui/shell"
import { SidebarNav } from "~/components/layout/sidebar-nav"
import { UserMenu } from "~/components/layout/user-menu"
import { WorkspaceMenu } from "~/components/layout/workspace-menu"
import { LogoSymbol, LogoWordmark } from "~/components/logo"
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
        <>
          {/* The symbol sits in the nav icons' column and the wordmark starts where their labels do. */}
          <RailBrand
            logo={<LogoSymbol className="h-4" />}
            name={<LogoWordmark className="h-4" />}
            render={<Link to="/" />}
          />
          <RailTop aria-label="Current workspace">
            <WorkspaceMenu />
          </RailTop>
        </>
      }
      nav={<SidebarNav />}
      footer={
        <RailBottom aria-label="Account">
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
