import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { loadTimeSeriesChart } from "@underpin/ui/time-series-chart"
import { StatsView } from "~/components/stats/stats-view"
import { parseStatsSearch } from "~/lib/stats"
import { getWorkspaceStatsQuery } from "~/lib/stats-queries"
import { findActiveWorkspace, useActiveWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/stats")({
  validateSearch: parseStatsSearch,
  loaderDeps: ({ search }) => ({ days: search.days }),
  // Nothing here is awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient }, deps }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.prefetchQuery(getWorkspaceStatsQuery(workspace.id, deps.days))
      void loadTimeSeriesChart()
    }
  },
  component: WorkspaceStatsPage,
})

function WorkspaceStatsPage() {
  const search = Route.useSearch()
  const workspace = useActiveWorkspace()
  const query = useQuery({
    ...getWorkspaceStatsQuery(workspace.id, search.days),
    placeholderData: keepPreviousData,
  })

  return (
    <StatsView
      query={query}
      search={search}
      fallbackTitle="Analytics"
      description={() => `Clicks on every domain and link in ${workspace.name}.`}
    />
  )
}
