import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { DisabledReason } from "@underpin/ui/disabled-reason"
import { EmptyState } from "@underpin/ui/empty-state"
import { Page } from "@underpin/ui/page"
import { SectionHeader } from "@underpin/ui/section-header"
import { getErrorMessage } from "@underpin/utils"
import { useCallback, useMemo, useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "~/components/confirm-dialog"
import { AlertIcon, LinkIcon, PlusIcon, RefreshIcon } from "~/components/icons"
import { LinkDialog } from "~/components/links/link-dialog"
import { LinkListSkeleton, LinkRow } from "~/components/links/link-row"
import { LinkToolbar } from "~/components/links/link-toolbar"
import { orpc } from "~/lib/api"
import { getDomainsQuery } from "~/lib/domain-queries"
import {
  linksQuery,
  prefetchLinks,
  tagsQuery,
  useInvalidateLinks,
  useRefreshStaleRows,
} from "~/lib/link-queries"
import {
  DEFAULT_WIDEST_CLICKS,
  getKnownFilters,
  getLinkLabel,
  getWidestClicks,
  hasLinkFilters,
  type LinkFilters,
  type LinkItem,
  parseLinkFilters,
} from "~/lib/links"
import { findActiveWorkspace, useCurrentWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/links")({
  validateSearch: parseLinkFilters,
  loaderDeps: ({ search }) => search,
  // Nothing here is awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient }, deps }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      prefetchLinks(queryClient, workspace.id, deps)
      void queryClient.prefetchQuery(getDomainsQuery(workspace.id))
      void queryClient.prefetchQuery(tagsQuery(workspace.id))
    }
  },
  component: LinksPage,
})

const SKELETON_ROWS = 6

function LinksPage() {
  const workspace = useCurrentWorkspace()

  if (!workspace) {
    return null
  }

  return <LinkList workspaceId={workspace.id} />
}

interface LinkListProps {
  workspaceId: string
}

function LinkList({ workspaceId }: LinkListProps) {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const invalidate = useInvalidateLinks()
  const refreshStaleRows = useRefreshStaleRows()

  const domains = useQuery(getDomainsQuery(workspaceId))
  const tags = useQuery(tagsQuery(workspaceId))
  const filters = useMemo(
    () => getKnownFilters(search, domains.data, tags.data),
    [search, domains.data, tags.data],
  )
  const links = useInfiniteQuery(linksQuery(workspaceId, filters))
  const update = useMutation(orpc.links.update.mutationOptions())
  const remove = useMutation(orpc.links.delete.mutationOptions())

  const [dialog, setDialog] = useState<{ link?: LinkItem } | null>(null)
  const [archiving, setArchiving] = useState<LinkItem | null>(null)
  const [deleting, setDeleting] = useState<LinkItem | null>(null)

  const rows = links.data?.pages.flatMap(page => page.links) ?? []

  // Kept across pages and refetches, so a row's sparkline stays put. It can only grow.
  const [widestClicks, setWidestClicks] = useState(DEFAULT_WIDEST_CLICKS)
  const nextWidestClicks = getWidestClicks(rows, widestClicks)

  if (nextWidestClicks !== widestClicks) {
    setWidestClicks(nextWidestClicks)
  }

  const domainRows = domains.data ?? []
  // A workspace with no links has nothing to search or filter.
  const isEmpty = links.isSuccess && rows.length === 0 && !hasLinkFilters(filters)
  const hasNoDomain = domains.isSuccess && domainRows.length === 0
  const noDomainReason = hasNoDomain ? "Add a domain to this workspace first." : undefined

  const handleFiltersChange = useCallback(
    (next: LinkFilters) => void navigate({ search: next, replace: true }),
    [navigate],
  )

  async function setStatus(link: LinkItem, status: "active" | "archived") {
    await update.mutateAsync({ workspaceId, linkId: link.id, status })
    await invalidate()
    toast.success(status === "active" ? "Link restored" : "Link archived")
  }

  function restore(link: LinkItem) {
    setStatus(link, "active").catch(async (error: unknown) => {
      toast.error(getErrorMessage(error))
      await refreshStaleRows(error)
    })
  }

  async function deleteLink(link: LinkItem) {
    await remove.mutateAsync({ workspaceId, linkId: link.id })
    await invalidate()
    toast.success("Link deleted")
  }

  function renderList() {
    if (links.isPending) {
      return <LinkListSkeleton rows={SKELETON_ROWS} />
    }

    // A failed next page keeps `data`, so the rows already loaded stay on screen.
    if (!links.data) {
      return (
        <Card>
          <EmptyState
            icon={<AlertIcon />}
            title="Links did not load"
            description={getErrorMessage(links.error)}
            action={
              <Button
                variant="secondary"
                prefix={<RefreshIcon />}
                onClick={() => void links.refetch()}
              >
                Try again
              </Button>
            }
          />
        </Card>
      )
    }

    if (rows.length === 0) {
      return (
        <Card>
          {hasLinkFilters(filters) ? (
            <EmptyState
              icon={<LinkIcon />}
              title="No links match"
              description="Try another search, or clear the filters."
            />
          ) : (
            <EmptyState
              icon={<LinkIcon />}
              title="No links yet"
              description={
                hasNoDomain
                  ? "Links live on a domain. Add a domain to this workspace first."
                  : "Create a link, then share it to start counting clicks."
              }
              action={
                hasNoDomain && (
                  <Button render={<Link to="/settings/domains" />}>Open domain settings</Button>
                )
              }
            />
          )}
        </Card>
      )
    }

    return (
      <>
        <Card render={<ul aria-busy={links.isPlaceholderData} />} divided>
          {rows.map(link => (
            <LinkRow
              key={link.id}
              link={link}
              widestClicks={widestClicks}
              onEdit={() => setDialog({ link })}
              onArchive={() => setArchiving(link)}
              onRestore={() => restore(link)}
              onDelete={() => setDeleting(link)}
            />
          ))}
        </Card>

        {links.hasNextPage && (
          <div className="flex items-center justify-center gap-3 max-sm:flex-col">
            {links.isFetchNextPageError && (
              <p role="alert" className="text-copy text-danger-ink">
                More links did not load.
              </p>
            )}

            <Button
              variant="secondary"
              isPending={links.isFetchingNextPage}
              className="max-sm:w-full"
              onClick={() => void links.fetchNextPage()}
            >
              {links.isFetchNextPageError ? "Try again" : "Load more"}
            </Button>
          </div>
        )}
      </>
    )
  }

  return (
    <Page>
      <SectionHeader
        title="Links"
        actions={
          <DisabledReason reason={noDomainReason}>
            <Button prefix={<PlusIcon />} onClick={() => setDialog({})}>
              New link…
            </Button>
          </DisabledReason>
        }
      />

      {!isEmpty && (
        <LinkToolbar
          filters={filters}
          domains={domainRows}
          tags={tags.data ?? []}
          isLoading={domains.isPending || tags.isPending}
          onChange={handleFiltersChange}
        />
      )}

      {renderList()}

      <LinkDialog
        target={dialog}
        workspaceId={workspaceId}
        domains={domainRows}
        filteredDomainId={filters.domainId}
        onClose={() => setDialog(null)}
      />

      <ConfirmDialog
        item={archiving}
        title="Archive this link?"
        description={link =>
          `${getLinkLabel(link)} stops redirecting, and visitors get this domain's 404 page. Its clicks stay, and you can restore it at any time.`
        }
        action="Archive link"
        tone="neutral"
        onClose={() => setArchiving(null)}
        onConfirm={link => setStatus(link, "archived")}
        onFailure={refreshStaleRows}
      />

      <ConfirmDialog
        item={deleting}
        title="Delete this link?"
        description={link =>
          `${getLinkLabel(link)} and all of its clicks go for good. This cannot be undone.`
        }
        action="Delete link"
        onClose={() => setDeleting(null)}
        onConfirm={deleteLink}
        onFailure={refreshStaleRows}
      />
    </Page>
  )
}
