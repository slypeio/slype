import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { DisabledReason } from "@underpin/ui/disabled-reason"
import { Page } from "@underpin/ui/page"
import { SectionHeader } from "@underpin/ui/section-header"
import { TableMessage } from "@underpin/ui/table"
import { getErrorMessage } from "@underpin/utils"
import { useCallback, useMemo, useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "~/components/confirm-dialog"
import { LinkIcon, PlusIcon, RefreshIcon, SearchIcon } from "~/components/icons"
import { LinkDialog } from "~/components/links/link-dialog"
import { LinkTable } from "~/components/links/link-table"
import { LinkToolbar } from "~/components/links/link-toolbar"
import { orpc } from "~/lib/api"
import { getDomainsQuery } from "~/lib/domain-queries"
import {
  LINKS_PER_PAGE,
  linksQuery,
  prefetchLinks,
  tagsQuery,
  useInvalidateLinks,
  useRefreshStaleRows,
} from "~/lib/link-queries"
import {
  formatPageParam,
  getKnownFilters,
  getLinkLabel,
  hasLinkFilters,
  hasUnreadablePage,
  type LinkFilters,
  type LinkItem,
  parseLinkSearch,
} from "~/lib/links"
import { findActiveWorkspace, useCurrentWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/links")({
  validateSearch: parseLinkSearch,
  // `?page=1` and a page the list cannot read drop out, so the address shows what the list shows.
  beforeLoad: ({ location, search }) => {
    if (hasUnreadablePage(location.search, search)) {
      throw redirect({ to: "/links", search: { ...search, page: undefined }, replace: true })
    }
  },
  loaderDeps: ({ search }) => search,
  // Nothing here is awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient }, deps: { page, ...filters } }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      prefetchLinks(queryClient, workspace.id, filters, page ?? 1)
      void queryClient.prefetchQuery(getDomainsQuery(workspace.id))
      void queryClient.prefetchQuery(tagsQuery(workspace.id))
    }
  },
  component: LinksPage,
})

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
  const { page = 1, search, domainId, tagId, status } = Route.useSearch()
  const navigate = Route.useNavigate()
  const invalidate = useInvalidateLinks()
  const refreshStaleRows = useRefreshStaleRows()

  const domains = useQuery(getDomainsQuery(workspaceId))
  const tags = useQuery(tagsQuery(workspaceId))
  const filters = useMemo(
    () => getKnownFilters({ search, domainId, tagId, status }, domains.data, tags.data),
    [search, domainId, tagId, status, domains.data, tags.data],
  )
  const links = useQuery(linksQuery(workspaceId, filters, page))
  const update = useMutation(orpc.links.update.mutationOptions())
  const remove = useMutation(orpc.links.delete.mutationOptions())

  const [dialog, setDialog] = useState<{ link?: LinkItem } | null>(null)
  const [archiving, setArchiving] = useState<LinkItem | null>(null)
  const [deleting, setDeleting] = useState<LinkItem | null>(null)

  const domainRows = domains.data ?? []
  const isFiltered = hasLinkFilters(filters)
  // A workspace with no links has nothing to search or filter.
  const isEmpty = links.data?.total === 0 && !isFiltered
  const hasNoDomain = domains.isSuccess && domainRows.length === 0
  const noDomainReason = hasNoDomain ? "Add a domain to this workspace first." : undefined

  // A new filter starts over on page 1, since the page the reader was on holds other links.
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

  function renderMessage() {
    if (links.isError && !links.data) {
      return (
        <TableMessage
          kind="error"
          title="Links did not load"
          description={getErrorMessage(links.error)}
          action={
            <Button
              variant="secondary"
              size="sm"
              prefix={<RefreshIcon />}
              onClick={() => void links.refetch()}
            >
              Try again
            </Button>
          }
        />
      )
    }

    if (isFiltered) {
      return (
        <TableMessage
          kind="filtered"
          icon={filters.search ? <SearchIcon /> : undefined}
          title="No links match"
          description="Try another search, or clear the filters."
          action={
            <Button variant="secondary" size="sm" onClick={() => handleFiltersChange({})}>
              Clear filters
            </Button>
          }
        />
      )
    }

    return (
      <TableMessage
        kind="empty"
        icon={<LinkIcon />}
        title="No links yet"
        description={
          hasNoDomain
            ? "Links live on a domain. Add a domain to this workspace first."
            : "Create a link, then share it to start counting clicks."
        }
        action={
          hasNoDomain && (
            <Button size="sm" render={<Link to="/settings/domains" />}>
              Open domain settings
            </Button>
          )
        }
      />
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

      <LinkTable
        links={links.data?.items}
        total={links.data?.total}
        loading={links.isPending || links.isPlaceholderData}
        state={{ page, perPage: LINKS_PER_PAGE }}
        onStateChange={(next, { replace }) =>
          void navigate({
            search: previous => ({ ...previous, page: formatPageParam(next.page) }),
            replace,
          })
        }
        message={renderMessage()}
        onEdit={link => setDialog({ link })}
        onArchive={setArchiving}
        onRestore={restore}
        onDelete={setDeleting}
      />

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
