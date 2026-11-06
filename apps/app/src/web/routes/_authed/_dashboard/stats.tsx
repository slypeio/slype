import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { StatsView } from "~/web/components/stats/stats-view"
import { orpc } from "~/web/lib/api"
import { getDayRange, parseStatsSearch } from "~/web/lib/stats"
import { useCurrentWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/stats")({
  validateSearch: parseStatsSearch,
  component: WorkspaceStatsPage,
})

function WorkspaceStatsPage() {
  const search = Route.useSearch()
  const workspace = useCurrentWorkspace()
  const query = useQuery(
    orpc.stats.workspace.queryOptions({
      input: workspace ? { workspaceId: workspace.id, ...getDayRange(search.days) } : skipToken,
      placeholderData: keepPreviousData,
    }),
  )

  return (
    <StatsView
      query={query}
      search={search}
      fallbackTitle="Stats"
      description={() => `Clicks on every domain and link in ${workspace?.name}.`}
    />
  )
}
