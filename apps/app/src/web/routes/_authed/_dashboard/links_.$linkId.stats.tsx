import { InlineAction } from "@dirstack/ui/inline-action"
import { Skeleton } from "@dirstack/ui/skeleton"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { StatsView } from "~/web/components/stats/stats-view"
import { loadChart } from "~/web/components/stats/time-series-chart"
import { getLinkLabel } from "~/web/lib/links"
import { parseStatsSearch } from "~/web/lib/stats"
import { linkStatsQuery } from "~/web/lib/stats-queries"
import { findActiveWorkspace, useActiveWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/links_/$linkId/stats")({
  validateSearch: parseStatsSearch,
  loaderDeps: ({ search }) => ({ days: search.days }),
  // Nothing here is awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient }, deps, params }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.prefetchQuery(linkStatsQuery(workspace.id, params.linkId, deps.days))
      void loadChart()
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
    ...linkStatsQuery(workspace.id, linkId, search.days),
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
      breadcrumbs={stats => (
        <nav aria-label="Breadcrumb" className="flex gap-2 text-ink-muted text-sm">
          <InlineAction render={<Link to="/stats" search={search} />}>Stats</InlineAction>
          {stats && (
            <>
              <span aria-hidden>/</span>
              <InlineAction
                render={
                  <Link
                    to="/domains/$domainId/stats"
                    params={{ domainId: stats.link.domainId }}
                    search={search}
                  />
                }
              >
                {stats.link.hostname}
              </InlineAction>
            </>
          )}
        </nav>
      )}
    />
  )
}
