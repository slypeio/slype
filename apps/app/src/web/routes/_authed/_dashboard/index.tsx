import { Badge } from "@dirstack/ui/badge"
import { Card } from "@dirstack/ui/card"
import { EmptyState } from "@dirstack/ui/empty-state"
import { Heading } from "@dirstack/ui/heading"
import { Page } from "@dirstack/ui/page"
import { createFileRoute } from "@tanstack/react-router"
import { LinkIcon } from "~/web/components/icons"
import { useCurrentWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/")({
  component: HomePage,
})

function HomePage() {
  const workspace = useCurrentWorkspace()

  if (!workspace) {
    return null
  }

  return (
    <Page>
      <header className="flex items-center gap-2">
        <Heading size="h4" as="h1" className="truncate">
          {workspace.name}
        </Heading>
        <Badge className="capitalize">{workspace.role}</Badge>
      </header>

      <Card>
        <EmptyState
          icon={<LinkIcon />}
          title="This workspace is ready"
          description="Its domains, links and stats will show up here."
        />
      </Card>
    </Page>
  )
}
