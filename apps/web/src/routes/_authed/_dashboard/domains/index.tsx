import { hasRole } from "@slype/core/members"
import { noop, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link, useRouter } from "@tanstack/react-router"
import { Badge } from "@underpin/ui/badge"
import { Button } from "@underpin/ui/button"
import { DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { PlusIcon } from "@underpin/ui/icons"
import { MenuItem } from "@underpin/ui/menu"
import { Page } from "@underpin/ui/page"
import { RouterRowLink } from "@underpin/ui/router"
import { SectionHeader } from "@underpin/ui/section-header"
import { DataTableDragHandle, SortableDataTable } from "@underpin/ui/sortable-data-table"
import {
  TableActionsCell,
  TableActionsMenu,
  TableBadgeCell,
  TableDateCell,
  TableIdentityCell,
  TableMessage,
  TableNumberCell,
} from "@underpin/ui/table"
import { getErrorMessage } from "@underpin/utils"
import { useState } from "react"
import { NewDomainDialog } from "~/components/domains/new-domain-dialog"
import { ChartIcon, GlobeIcon } from "~/components/icons"
import { ShortDate } from "~/components/short-date"
import { getDomainsQuery, useDomainOrder } from "~/lib/domain-queries"
import { getDomainStatus } from "~/lib/domains"
import type { DomainItem } from "~/lib/links"
import { formatExactCount } from "~/lib/stats"
import { findActiveWorkspace, useActiveWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/domains/")({
  // Not awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient } }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.query(getDomainsQuery(workspace.id)).catch(noop)
    }
  },
  component: DomainsPage,
})

const column = createDataTableColumnHelper<DomainItem>()

const COLUMNS = column.columns([
  column.display({
    id: "domain",
    header: "Domain",
    cell: ({ row }) => (
      <TableIdentityCell
        leading={
          <>
            <DataTableDragHandle />
            <GlobeIcon className="size-4 text-ink-muted" />
          </>
        }
        title={<DataTableRowLink>{row.original.hostname}</DataTableRowLink>}
      />
    ),
  }),
  column.display({
    id: "status",
    header: "Status",
    meta: { width: "9.5rem", align: "end" },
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
    id: "links",
    header: "Links",
    meta: { width: "5rem", align: "end", priority: "medium" },
    cell: ({ row }) => (
      <TableNumberCell>{formatExactCount(row.original.linkCount)}</TableNumberCell>
    ),
  }),
  column.display({
    id: "createdAt",
    header: "Added",
    meta: { width: "8rem", align: "end", priority: "medium" },
    cell: ({ row }) => (
      <TableDateCell className="whitespace-nowrap">
        <ShortDate date={row.original.createdAt} />
      </TableDateCell>
    ),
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

function DomainsPage() {
  const router = useRouter()
  const workspace = useActiveWorkspace()
  const domains = useQuery(getDomainsQuery(workspace.id))
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const canManage = hasRole(workspace.role, "admin")
  const order = useDomainOrder(workspace.id, domains.data)

  const newDomainButton = canManage && (
    <Button variant="secondary" prefix={<PlusIcon />} onClick={() => setIsDialogOpen(true)}>
      New domain…
    </Button>
  )

  return (
    <Page width="narrow" className="mx-auto">
      <SectionHeader
        title="Domains"
        description="Each domain serves its own links, once DNS proves it is yours."
        actions={!!domains.data?.length && newDomainButton}
      />

      <SortableDataTable
        aria-label="Domains"
        noun="domain"
        columns={COLUMNS}
        data={order.domains ?? []}
        disabled={!canManage}
        handleVisibility="hover"
        onMove={order.move}
        getRowId={domain => domain.id}
        getRowLabel={domain => domain.hostname}
        getRowHref={domain =>
          router.buildLocation({
            to: "/domains/$domainId",
            params: { domainId: domain.id },
          }).href
        }
        renderRowLink={<RouterRowLink />}
        format={formatExactCount}
        loading={domains.isPending}
        message={
          domains.isError ? (
            <TableMessage
              kind="error"
              title="Domains did not load"
              description={getErrorMessage(domains.error)}
              onRetry={() => void domains.refetch()}
            />
          ) : (
            <TableMessage
              kind="empty"
              icon={<GlobeIcon />}
              title="No domains yet"
              description="Connect a domain to start serving short links from it."
              action={newDomainButton}
            />
          )
        }
      />

      <NewDomainDialog open={isDialogOpen} onOpenChange={setIsDialogOpen} />
    </Page>
  )
}
