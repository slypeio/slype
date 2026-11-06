import { InlineAction } from "@dirstack/ui/inline-action"
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { StatsView } from "~/web/components/stats/stats-view"
import { orpc } from "~/web/lib/api"
import { getDayRange, parseStatsSearch } from "~/web/lib/stats"
import { useCurrentWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/links_/$linkId/stats")({
  validateSearch: parseStatsSearch,
  // A fresh mount keeps one record's numbers from standing in while the next record's load.
  remountDeps: ({ params }) => params,
  component: LinkStatsPage,
})

function LinkStatsPage() {
  const { linkId } = Route.useParams()
  const search = Route.useSearch()
  const workspace = useCurrentWorkspace()
  const query = useQuery(
    orpc.stats.link.queryOptions({
      input: workspace
        ? { workspaceId: workspace.id, linkId, ...getDayRange(search.days) }
        : skipToken,
      placeholderData: keepPreviousData,
    }),
  )

  return (
    <StatsView
      query={query}
      search={search}
      subject="link"
      showLinks={false}
      title={stats => (
        <span className="wrap-anywhere">
          {stats.link.title ?? `${stats.link.hostname}/${stats.link.slug}`}
        </span>
      )}
      fallbackTitle="Link stats"
      description={stats =>
        stats && (
          <span title={stats.link.destination} className="block truncate">
            {stats.link.destination}
          </span>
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
