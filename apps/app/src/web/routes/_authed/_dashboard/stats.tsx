import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { StatsView } from "~/web/components/stats/stats-view"
import { loadChart } from "~/web/components/stats/time-series-chart"
import { parseStatsSearch } from "~/web/lib/stats"
import { workspaceStatsQuery } from "~/web/lib/stats-queries"
import { findActiveWorkspace, useActiveWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/stats")({
  validateSearch: parseStatsSearch,
  loaderDeps: ({ search }) => ({ days: search.days }),
  // Nothing here is awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient }, deps }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.prefetchQuery(workspaceStatsQuery(workspace.id, deps.days))
      void loadChart()
    }
  },
  component: WorkspaceStatsPage,
})

function WorkspaceStatsPage() {
  const search = Route.useSearch()
  const workspace = useActiveWorkspace()
  const query = useQuery({
    ...workspaceStatsQuery(workspace.id, search.days),
    placeholderData: keepPreviousData,
  })

  return (
    <StatsView
      query={query}
      search={search}
      fallbackTitle="Stats"
      description={() => `Clicks on every domain and link in ${workspace.name}.`}
    />
  )
}
