import { Link, useRouter } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { DataTable, DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { MenuItem } from "@underpin/ui/menu"
import {
  TableActionsCell,
  TableActionsMenu,
  TableBadgeCell,
  TableCell,
  TableDateCell,
  TableNumberCell,
} from "@underpin/ui/table"
import type { ReactNode } from "react"
import { ChartIcon, GlobeIcon } from "~/components/icons"
import { RouterRowLink } from "~/components/router-row-link"
import { ZonedTime } from "~/components/zoned-time"
import { getDomainStatus } from "~/lib/domains"
import type { DomainItem } from "~/lib/links"
import { formatCount } from "~/lib/stats"

const column = createDataTableColumnHelper<DomainItem>()

const COLUMNS = column.columns([
  column.display({
    id: "domain",
    header: "Domain",
    cell: ({ row: { original: domain } }) => (
      <TableCell className="gap-2.5">
        <GlobeIcon className="size-4 shrink-0 text-ink-muted" />
        <DataTableRowLink className="font-medium">{domain.hostname}</DataTableRowLink>
      </TableCell>
    ),
  }),
  column.display({
    id: "links",
    header: "Links",
    meta: { width: "5rem", align: "end", priority: "medium" },
    cell: ({ row }) => <TableNumberCell>{formatCount(row.original.linkCount)}</TableNumberCell>,
  }),
  column.display({
    id: "createdAt",
    header: "Added",
    meta: { width: "6.5rem", align: "end", priority: "medium" },
    cell: ({ row }) => (
      <TableDateCell>
        <ZonedTime date={row.original.createdAt} />
      </TableDateCell>
    ),
  }),
  column.display({
    id: "status",
    header: "Status",
    meta: { width: "9.5rem" },
    cell: ({ row }) => {
      const status = getDomainStatus(row.original)

      return (
        <TableBadgeCell>
          <Badge tone={status.tone}>{status.label}</Badge>
        </TableBadgeCell>
      )
    },
  }),
  column.display({
    id: "menu",
    header: () => <span className="sr-only">Actions</span>,
    meta: { width: "3.5rem", skeleton: false },
    cell: ({ row: { original: domain } }) => (
      <TableActionsCell>
        <TableActionsMenu label={`Actions for ${domain.hostname}`}>
          <MenuItem
            render={<Link to="/domains/$domainId/stats" params={{ domainId: domain.id }} />}
          >
            <ChartIcon />
            View stats
          </MenuItem>
        </TableActionsMenu>
      </TableActionsCell>
    ),
  }),
])

/** The rows while the list loads, one array so the table's input stays stable. */
const NO_ROWS: DomainItem[] = []

interface DomainTableProps {
  domains: DomainItem[] | undefined
  loading: boolean
  /** Stands in for the rows when there are none: empty or failed. */
  message: ReactNode
}

/** The workspace's domains, each row opening the domain's settings. */
export function DomainTable({ domains, loading, message }: DomainTableProps) {
  const router = useRouter()

  return (
    <DataTable
      aria-label="Domains"
      columns={COLUMNS}
      data={domains ?? NO_ROWS}
      renderRowLink={<RouterRowLink />}
      format={formatCount}
      getRowId={domain => domain.id}
      getRowLabel={domain => domain.hostname}
      loading={loading}
      message={message}
      getRowHref={domain =>
        router.buildLocation({
          to: "/settings/domains/$domainId",
          params: { domainId: domain.id },
        }).href
      }
    />
  )
}
