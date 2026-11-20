import { Link, useRouter } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { CopyButton } from "@underpin/ui/copy-button"
import { DataTable, type DataTableChangeOptions, DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableColumnHelper, type DataTableState } from "@underpin/ui/data-table-state"
import { MenuItem, MenuSeparator } from "@underpin/ui/menu"
import {
  TableActionsCell,
  TableCell,
  TableDateCell,
  TableIdentityCell,
  TableNumberCell,
  TableSparklineCell,
  TableTagsCell,
} from "@underpin/ui/table"
import { cn } from "@underpin/ui/variants"
import { createContext, type ReactNode, use } from "react"
import { Favicon } from "~/components/favicon"
import { HintBadge } from "~/components/hint-badge"
import {
  ArchiveIcon,
  BlockedIcon,
  DeleteIcon,
  EditIcon,
  ExternalLinkIcon,
  LockIcon,
  RestoreIcon,
} from "~/components/icons"
import { RouterRowLink } from "~/components/router-row-link"
import { RowMenu } from "~/components/row-menu"
import { ZonedTime } from "~/components/zoned-time"
import { findDestinationHostname } from "~/lib/favicons"
import {
  findLinkStatusNote,
  getDestinationLabel,
  getLinkLabel,
  getLinkLimits,
  getShortUrl,
  LINK_STATUSES,
  type LinkItem,
} from "~/lib/links"
import { formatCompactCount, formatCount } from "~/lib/stats"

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
    <RowMenu label={`Actions for ${label}`}>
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
    </RowMenu>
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

const column = createDataTableColumnHelper<LinkItem>()

const COLUMNS = column.columns([
  column.display({
    id: "link",
    header: "Link",
    cell: ({ row: { original: link } }) => {
      const hostname = findDestinationHostname(link.destination)

      return (
        <TableIdentityCell
          leading={hostname && <Favicon hostname={hostname} tile />}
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
        <ZonedTime date={row.original.createdAt} />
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

/** The rows while the first page loads, one array so the table's input stays stable. */
const NO_ROWS: LinkItem[] = []

interface LinkTableProps extends LinkActions {
  links: LinkItem[] | undefined
  /**
   * Every link the filters match, across all pages. Unknown while no page has arrived, and the
   * table then draws no footer: a count of 0 would move a failed later page back to page 1.
   */
  total: number | undefined
  loading: boolean
  state: DataTableState
  onStateChange: (state: DataTableState, options: DataTableChangeOptions) => void
  /** Stands in for the rows when there are none: empty, filtered or failed. */
  message: ReactNode
}

/** The link list: one page of links, each row opening the link's stats, with the pages footer. */
export function LinkTable({
  links,
  total,
  loading,
  state,
  onStateChange,
  message,
  onEdit,
  onArchive,
  onRestore,
  onDelete,
}: LinkTableProps) {
  const router = useRouter()

  return (
    <LinkActionsContext value={{ onEdit, onArchive, onRestore, onDelete }}>
      <DataTable
        aria-label="Links"
        columns={COLUMNS}
        data={links ?? NO_ROWS}
        getRowId={link => link.id}
        getRowLabel={getLinkLabel}
        state={state}
        onStateChange={onStateChange}
        pagination={total === undefined ? undefined : { type: "pages", total }}
        loading={loading}
        message={message}
        getRowHref={link =>
          router.buildLocation({ to: "/links/$linkId", params: { linkId: link.id } }).href
        }
        renderRowLink={<RouterRowLink />}
        isRowInactive={link => link.status === "archived"}
        size="identity"
        format={formatCount}
      />
    </LinkActionsContext>
  )
}
