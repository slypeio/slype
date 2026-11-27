import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { ActionsMenu, MenuItem } from "@underpin/ui/menu"
import { BackLink } from "@underpin/ui/section-header"
import { Skeleton } from "@underpin/ui/skeleton"
import { loadTimeSeriesChart } from "@underpin/ui/time-series-chart"
import { ChartIcon } from "~/components/icons"
import { StatsView } from "~/components/stats/stats-view"
import { getLinkLabel } from "~/lib/links"
import { parseStatsSearch } from "~/lib/stats"
import { getLinkStatsQuery } from "~/lib/stats-queries"
import { findActiveWorkspace, useActiveWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/links_/$linkId")({
  validateSearch: parseStatsSearch,
  loaderDeps: ({ search }) => ({ days: search.days }),
  // Nothing here is awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient }, deps, params }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.prefetchQuery(getLinkStatsQuery(workspace.id, params.linkId, deps.days))
      void loadTimeSeriesChart()
    }
  },
  // A fresh mount keeps one record's numbers from standing in while the next record's load.
  remountDeps: ({ params }) => params,
  component: LinkStatsPage,
})

function LinkStatsPage() {
  const { linkId } = Route.useParams()
  const search = Route.useSearch()
  const workspace = useActiveWorkspace()
  const query = useQuery({
    ...getLinkStatsQuery(workspace.id, linkId, search.days),
    placeholderData: keepPreviousData,
  })

  return (
    <StatsView
      query={query}
      search={search}
      subject="link"
      showLinks={false}
      title={stats => <span className="wrap-anywhere">{getLinkLabel(stats.link)}</span>}
      fallbackTitle="Link stats"
      description={stats =>
        stats ? (
          <span title={stats.link.destination} className="block truncate">
            {stats.link.destination}
          </span>
        ) : (
          <Skeleton render={<span />} className="inline-block h-3.5 w-64 max-w-full align-middle" />
        )
      }
      back={<BackLink render={<Link to="/links" />}>Links</BackLink>}
      // The back link goes to the list, so the domain's stats sit here, over the same range.
      actions={stats => (
        <ActionsMenu label={`Actions for ${getLinkLabel(stats.link)}`} placement="page">
          <MenuItem
            render={
              <Link
                to="/domains/$domainId/stats"
                params={{ domainId: stats.link.domainId }}
                search={search}
              />
            }
          >
            <ChartIcon />
            View {stats.link.hostname} stats
          </MenuItem>
        </ActionsMenu>
      )}
    />
  )
}
