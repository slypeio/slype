import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link, redirect, useRouter } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { CopyButton } from "@underpin/ui/copy-button"
import { DataTable, DataTableRowLink } from "@underpin/ui/data-table"
import { changeDataTableState, createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { DisabledReason } from "@underpin/ui/disabled-reason"
import { Favicon } from "@underpin/ui/favicon"
import { MenuItem, MenuSeparator } from "@underpin/ui/menu"
import { Page } from "@underpin/ui/page"
import { RelativeTime } from "@underpin/ui/relative-time"
import { RouterRowLink, useDataTableRoute } from "@underpin/ui/router"
import { SearchInput } from "@underpin/ui/search-input"
import { SectionHeader } from "@underpin/ui/section-header"
import { Skeleton } from "@underpin/ui/skeleton"
import {
  TableActionsCell,
  TableActionsMenu,
  TableCell,
  TableDateCell,
  TableIdentityCell,
  TableMessage,
  TableNumberCell,
  TableSparklineCell,
  TableTagsCell,
} from "@underpin/ui/table"
import { TableFacetFilter, TableToolbar } from "@underpin/ui/table-toolbar"
import { cn } from "@underpin/ui/variants"
import { getErrorMessage } from "@underpin/utils"
import { createContext, use, useMemo, useState } from "react"
import { toast } from "sonner"
import { HintBadge } from "~/components/hint-badge"
import {
  ArchiveIcon,
  BlockedIcon,
  DeleteIcon,
  EditIcon,
  ExternalLinkIcon,
  LinkIcon,
  LockIcon,
  PlusIcon,
  RestoreIcon,
  SearchIcon,
} from "~/components/icons"
import { LinkDialog } from "~/components/links/link-dialog"
import { LINK_TABLE_SEARCH } from "~/components/links/link-table"
import { orpc } from "~/lib/api"
import { DISPLAY_LOCALE, formatShortDate, HOUR_CYCLE } from "~/lib/dates"
import { getDomainsQuery } from "~/lib/domain-queries"
import { findDestinationHostname, getFaviconUrl } from "~/lib/favicons"
import {
  linksQuery,
  prefetchLinks,
  tagsQuery,
  useInvalidateLinks,
  useConfirmFailure,
  useRefreshStaleRows,
} from "~/lib/link-queries"
import {
  findLinkStatusNote,
  getDestinationLabel,
  getDomainOptions,
  getKnownFilters,
  getTableFilters,
  getLinkLabel,
  getLinkLimits,
  getShortUrl,
  hasLinkFilters,
  hasUnreadablePage,
  LINK_STATUSES,
  type LinkItem,
  parseLinkSearch,
} from "~/lib/links"
import { formatCompactCount, formatCount } from "~/lib/stats"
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

/** What a row's menu does, handed down through context so the columns stay one stable list. */
interface LinkActions {
  onEdit: (link: LinkItem) => void
  onArchive: (link: LinkItem) => void
  onRestore: (link: LinkItem) => void
  onDelete: (link: LinkItem) => void
}

const LinkActionsContext = createContext<LinkActions | null>(null)

/** A control in the name cell, above the link that covers the row. */
const ABOVE_ROW_LINK = "relative z-10"

// The button's padding around its 14px icon is taken back, so the icon sits close to the name.
const COPY_CLASSES = "-mx-1 pointer-coarse:-my-2 pointer-coarse:size-10"

interface LinkMenuProps {
  link: LinkItem
}

function LinkMenu({ link }: LinkMenuProps) {
  const actions = use(LinkActionsContext)
  const limits = getLinkLimits(link)
  const label = getLinkLabel(link)

  if (!actions) {
    return null
  }

  return (
    <TableActionsMenu label={`Actions for ${label}`}>
      {link.status === "active" && (
        <MenuItem
          render={
            <a
              href={getShortUrl(link)}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${label} in a new tab`}
            />
          }
        >
          <ExternalLinkIcon />
          Open link
        </MenuItem>
      )}

      <MenuItem disabledReason={limits.edit} onClick={() => actions.onEdit(link)}>
        <EditIcon />
        Edit
      </MenuItem>

      {link.status === "archived" ? (
        <MenuItem onClick={() => actions.onRestore(link)}>
          <RestoreIcon />
          Restore
        </MenuItem>
      ) : (
        <MenuItem disabledReason={limits.archive} onClick={() => actions.onArchive(link)}>
          <ArchiveIcon />
          Archive
        </MenuItem>
      )}

      <MenuSeparator />

      <MenuItem danger disabledReason={limits.delete} onClick={() => actions.onDelete(link)}>
        <DeleteIcon />
        Delete
      </MenuItem>
    </TableActionsMenu>
  )
}

interface LinkBadgesProps {
  link: LinkItem
}

/** What sits after the name: why it no longer redirects, a permanent slug, and the copy button. */
function LinkBadges({ link }: LinkBadgesProps) {
  const limits = getLinkLimits(link)
  const note = findLinkStatusNote(link.status)
  const label = getLinkLabel(link)

  return (
    <>
      {note && (
        <HintBadge
          label={LINK_STATUSES[link.status]}
          hint={note}
          tone={link.status === "blocked" ? "danger" : "neutral"}
          prefix={link.status === "blocked" ? <BlockedIcon /> : <ArchiveIcon />}
          className={ABOVE_ROW_LINK}
        />
      )}

      {link.isSharedDomain && limits.slug && (
        <HintBadge
          label="Permanent"
          hint="Shared domain. The slug can't change."
          variant="outline"
          prefix={<LockIcon />}
          className={ABOVE_ROW_LINK}
        />
      )}

      {link.status === "active" && (
        <CopyButton
          value={getShortUrl(link)}
          variant="ghost"
          bordered={false}
          size="xs"
          tooltip="Copy link"
          aria-label={`Copy ${label}`}
          className={cn(COPY_CLASSES, ABOVE_ROW_LINK)}
        />
      )}
    </>
  )
}

interface LinkDestinationProps {
  link: LinkItem
}

/** Where the link goes. An active link's destination opens in a new tab, above the row link. */
function LinkDestination({ link }: LinkDestinationProps) {
  const label = `→ ${getDestinationLabel(link.destination)}`

  if (link.status !== "active") {
    return <span title={link.destination}>{label}</span>
  }

  return (
    <a
      href={link.destination}
      target="_blank"
      rel="noreferrer"
      title={link.destination}
      className={cn(ABOVE_ROW_LINK, "hover:text-ink hover:underline")}
    >
      {label}
    </a>
  )
}

/** A filter's choices, from the labels by value the rest of the dashboard keeps. */
function toFacetOptions(labels: Record<string, string>) {
  return Object.entries(labels).map(([value, label]) => ({ value, label }))
}

const column = createDataTableColumnHelper<LinkItem>()

const COLUMNS = column.columns([
  column.display({
    id: "link",
    header: "Link",
    cell: ({ row: { original: link } }) => {
      const hostname = findDestinationHostname(link.destination)

      return (
        <TableIdentityCell
          leading={hostname && <Favicon src={getFaviconUrl(hostname)} name={hostname} size="lg" />}
          title={<DataTableRowLink>{getLinkLabel(link)}</DataTableRowLink>}
          extras={<LinkBadges link={link} />}
          detail={<LinkDestination link={link} />}
        />
      )
    },
  }),
  column.display({
    id: "tags",
    header: "Tags",
    meta: { width: "11rem", priority: "low" },
    cell: ({ row: { original: link } }) => (
      <TableTagsCell
        tags={link.tags.map(tag => (
          <Badge
            key={tag.id}
            size="sm"
            className={cn("max-w-20", ABOVE_ROW_LINK)}
            render={<Link to="/links" search={{ tagId: tag.id }} />}
          >
            {/* On a child, because `text-overflow` has no effect on a flex container. */}
            <span className="truncate">{tag.name}</span>
          </Badge>
        ))}
      />
    ),
  }),
  column.display({
    id: "createdAt",
    header: "Created",
    meta: { width: "6.5rem", align: "end", priority: "medium" },
    cell: ({ row }) => (
      <TableDateCell>
        <RelativeTime date={row.original.createdAt} locale={DISPLAY_LOCALE} hourCycle={HOUR_CYCLE}>
          {formatShortDate(row.original.createdAt)}
        </RelativeTime>
      </TableDateCell>
    ),
  }),
  column.display({
    id: "trend",
    header: "30 days",
    meta: { width: "6.5rem", priority: "low" },
    cell: ({ row: { original: link } }) =>
      // No recent clicks leaves the cell empty rather than drawing a flat line.
      link.dailyClicks.some(clicks => clicks > 0) ? (
        <TableSparklineCell data={link.dailyClicks} />
      ) : (
        <TableCell />
      ),
  }),
  column.display({
    id: "clicks",
    header: "Clicks",
    meta: { width: "5.5rem", align: "end" },
    cell: ({ row: { original: link } }) => (
      <TableNumberCell
        title={`${formatCount(link.clicks)} ${link.clicks === 1 ? "click" : "clicks"}`}
      >
        {formatCompactCount(link.clicks)}
      </TableNumberCell>
    ),
  }),
  column.display({
    id: "menu",
    header: () => <span className="sr-only">Actions</span>,
    meta: { width: "3.5rem", skeleton: false },
    cell: ({ row }) => (
      <TableActionsCell>
        <LinkMenu link={row.original} />
      </TableActionsCell>
    ),
  }),
])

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
  const linkSearch = Route.useSearch()
  const { page = 1, search, domainId, tagId, status } = linkSearch
  // The keys go in by hand, since TypeScript cannot infer renamed keys back from the table.
  const tableProps = useDataTableRoute(LINK_TABLE_SEARCH, linkSearch)
  const router = useRouter()
  const invalidate = useInvalidateLinks()
  const refreshStaleRows = useRefreshStaleRows()
  const reportFailure = useConfirmFailure()

  const domains = useQuery(getDomainsQuery(workspaceId))
  const tags = useQuery(tagsQuery(workspaceId))
  const filters = useMemo(
    () => getKnownFilters({ search, domainId, tagId, status }, domains.data, tags.data),
    [search, domainId, tagId, status, domains.data, tags.data],
  )
  const tableFilters = getTableFilters(filters)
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

  function clearFilters() {
    tableProps.onStateChange(
      changeDataTableState(tableProps.state, { search: undefined, filters: {} }),
      { replace: false },
    )
  }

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
          onRetry={() => void links.refetch()}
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
            <Button variant="secondary" size="sm" onClick={clearFilters}>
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

      <LinkActionsContext
        value={{
          onEdit: link => setDialog({ link }),
          onArchive: setArchiving,
          onRestore: restore,
          onDelete: setDeleting,
        }}
      >
        <DataTable
          aria-label="Links"
          columns={COLUMNS}
          data={links.data?.items ?? []}
          getRowId={link => link.id}
          getRowLabel={getLinkLabel}
          getRowHref={link =>
            router.buildLocation({ to: "/links/$linkId", params: { linkId: link.id } }).href
          }
          renderRowLink={<RouterRowLink />}
          isRowInactive={link => link.status === "archived"}
          size="identity"
          format={formatCount}
          {...tableProps}
          toolbar={({ setState }) =>
            !isEmpty && (
              <TableToolbar
                search={
                  // Every search runs the list, so it waits for a pause in the typing.
                  <SearchInput
                    debounce={200}
                    value={filters.search ?? ""}
                    placeholder="Search links"
                    aria-label="Search links"
                    maxLength={200}
                    onValueChange={next => setState({ search: next.trim() || undefined })}
                  />
                }
              >
                {(domains.isPending || tags.isPending) && (
                  <>
                    <Skeleton className="h-control w-28" />
                    <Skeleton className="h-control w-28" />
                  </>
                )}

                {domainRows.length > 1 && (
                  <TableFacetFilter
                    multiple={false}
                    label="Domain"
                    options={toFacetOptions(getDomainOptions(domainRows))}
                    value={tableFilters.domainId}
                    onValueChange={value =>
                      setState({ filters: { ...tableFilters, domainId: value } })
                    }
                  />
                )}

                {tags.data && tags.data.length > 0 && (
                  <TableFacetFilter
                    multiple={false}
                    label="Tag"
                    options={tags.data.map(tag => ({ value: tag.id, label: tag.name }))}
                    value={tableFilters.tagId}
                    onValueChange={value =>
                      setState({ filters: { ...tableFilters, tagId: value } })
                    }
                  />
                )}

                <TableFacetFilter
                  multiple={false}
                  label="Status"
                  options={toFacetOptions(LINK_STATUSES)}
                  value={tableFilters.status}
                  onValueChange={value => setState({ filters: { ...tableFilters, status: value } })}
                />
              </TableToolbar>
            )
          }
          pagination={{ type: "pages", total: links.data?.total }}
          loading={links.isPending || links.isPlaceholderData}
          message={renderMessage()}
        />
      </LinkActionsContext>

      <LinkDialog
        target={dialog}
        workspaceId={workspaceId}
        domains={domainRows}
        filteredDomainId={filters.domainId}
        onClose={() => setDialog(null)}
      />

      <ConfirmItemDialog
        item={archiving}
        title="Archive this link?"
        description={link =>
          `${getLinkLabel(link)} stops redirecting, and visitors get this domain's 404 page. Its clicks stay, and you can restore it at any time.`
        }
        action="Archive link"
        tone="neutral"
        onClose={() => setArchiving(null)}
        onConfirm={link => setStatus(link, "archived")}
        onError={error => reportFailure(error, () => setArchiving(null))}
      />

      <ConfirmItemDialog
        item={deleting}
        title="Delete this link?"
        description={link =>
          `${getLinkLabel(link)} and all of its clicks go for good. This cannot be undone.`
        }
        action="Delete link"
        onClose={() => setDeleting(null)}
        onConfirm={deleteLink}
        onError={error => reportFailure(error, () => setDeleting(null))}
      />
    </Page>
  )
}
