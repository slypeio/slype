import { InlineAction } from "@dirstack/ui/inline-action"
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { StatsView } from "~/web/components/stats/stats-view"
import { orpc } from "~/web/lib/api"
import { getDayRange, parseStatsSearch } from "~/web/lib/stats"
import { useCurrentWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/domains_/$domainId/stats")({
  validateSearch: parseStatsSearch,
  // A fresh mount keeps one record's numbers from standing in while the next record's load.
  remountDeps: ({ params }) => params,
  component: DomainStatsPage,
})

function DomainStatsPage() {
  const { domainId } = Route.useParams()
  const search = Route.useSearch()
  const workspace = useCurrentWorkspace()
  const query = useQuery(
    orpc.stats.domain.queryOptions({
      input: workspace
        ? { workspaceId: workspace.id, domainId, ...getDayRange(search.days) }
        : skipToken,
      placeholderData: keepPreviousData,
    }),
  )

  return (
    <StatsView
      query={query}
      search={search}
      subject="domain"
      title={stats => stats.domain.hostname}
      fallbackTitle="Domain stats"
      description={stats =>
        stats?.domain.shared
          ? "A shared domain. These stats cover this workspace's links."
          : undefined
      }
      breadcrumbs={() => (
        <nav aria-label="Breadcrumb" className="text-ink-muted text-sm">
          <InlineAction render={<Link to="/stats" search={search} />}>Stats</InlineAction>
        </nav>
      )}
    />
  )
}
