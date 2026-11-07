import { InlineAction } from "@dirstack/ui/inline-action"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { StatsView } from "~/web/components/stats/stats-view"
import { loadChart } from "~/web/components/stats/time-series-chart"
import { parseStatsSearch } from "~/web/lib/stats"
import { domainStatsQuery } from "~/web/lib/stats-queries"
import { findActiveWorkspace, useActiveWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/domains_/$domainId/stats")({
  validateSearch: parseStatsSearch,
  loaderDeps: ({ search }) => ({ days: search.days }),
  // Nothing here is awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient }, deps, params }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.prefetchQuery(domainStatsQuery(workspace.id, params.domainId, deps.days))
      void loadChart()
    }
  },
  // A fresh mount keeps one record's numbers from standing in while the next record's load.
  remountDeps: ({ params }) => params,
  component: DomainStatsPage,
})

function DomainStatsPage() {
  const { domainId } = Route.useParams()
  const search = Route.useSearch()
  const workspace = useActiveWorkspace()
  const query = useQuery({
    ...domainStatsQuery(workspace.id, domainId, search.days),
    placeholderData: keepPreviousData,
  })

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
