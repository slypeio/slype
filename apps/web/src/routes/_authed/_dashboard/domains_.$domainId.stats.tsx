import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { BackLink } from "@underpin/ui/section-header"
import { loadTimeSeriesChart } from "@underpin/ui/time-series-chart"
import { StatsView } from "~/components/stats/stats-view"
import { parseStatsSearch } from "~/lib/stats"
import { getDomainStatsQuery } from "~/lib/stats-queries"
import { findActiveWorkspace, useActiveWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/domains_/$domainId/stats")({
  validateSearch: parseStatsSearch,
  loaderDeps: ({ search }) => ({ days: search.days }),
  // Nothing here is awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient }, deps, params }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.prefetchQuery(getDomainStatsQuery(workspace.id, params.domainId, deps.days))
      void loadTimeSeriesChart()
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
    ...getDomainStatsQuery(workspace.id, domainId, search.days),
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
      back={<BackLink render={<Link to="/stats" search={search} />}>Analytics</BackLink>}
    />
  )
}
