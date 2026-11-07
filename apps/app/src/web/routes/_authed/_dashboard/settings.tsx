import { Heading } from "@dirstack/ui/heading"
import { Page } from "@dirstack/ui/page"
import { Skeleton } from "@dirstack/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@dirstack/ui/tabs"
import { createFileRoute, Link, Outlet, useLocation } from "@tanstack/react-router"
import { hasRole } from "@wend/core/members"
import { Suspense } from "react"
import { useActiveWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings")({
  component: SettingsLayout,
})

const SECTIONS = [
  { to: "/settings/domains", label: "Domains" },
  { to: "/settings/members", label: "Members" },
  { to: "/settings/api-keys", label: "API keys" },
] as const

function SettingsLayout() {
  const workspace = useActiveWorkspace()
  const { pathname } = useLocation()
  // Only admins reach API keys, so the row hides that section from everyone else.
  const sections = SECTIONS.filter(
    ({ to }) => to !== "/settings/api-keys" || hasRole(workspace.role, "admin"),
  )

  return (
    <Page width="narrow" className="mx-auto">
      <header className="flex flex-col gap-4">
        <Heading size="h4" as="h1">
          Settings
        </Heading>

        <Tabs value={sections.find(({ to }) => pathname.startsWith(to))?.to ?? null}>
          <TabsList aria-label="Settings sections">
            {sections.map(({ to, label }) => (
              <TabsTrigger key={to} value={to} nativeButton={false} render={<Link to={to} />}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </header>

      <Suspense fallback={<Skeleton className="h-48 rounded-lg" />}>
        {/* The key clears a page that failed on a role the caller no longer holds. */}
        <Outlet key={workspace.role} />
      </Suspense>
    </Page>
  )
}
