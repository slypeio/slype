import { noop, useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { DataTable, DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableSearch } from "@underpin/ui/data-table-search"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { DeleteIcon, PlusIcon } from "@underpin/ui/icons"
import { MenuItem, MenuSeparator } from "@underpin/ui/menu"
import { Page } from "@underpin/ui/page"
import { RouterRowLink, useDataTableRoute } from "@underpin/ui/router"
import { SectionHeader } from "@underpin/ui/section-header"
import {
  TableActionsCell,
  TableActionsMenu,
  TableDateCell,
  TableIdentityCell,
  TableMessage,
  TableNumberCell,
} from "@underpin/ui/table"
import { getErrorMessage } from "@underpin/utils"
import { useMemo, useState } from "react"
import { toast } from "sonner"
import { EditIcon, TagIcon } from "~/components/icons"
import { TagDialog } from "~/components/links/tag-dialog"
import { ShortDate } from "~/components/short-date"
import { orpc } from "~/lib/api"
import { getTagsQuery, useConfirmFailure, useInvalidateLinks } from "~/lib/link-queries"
import { formatLinkCount, sortTags, type TagItem } from "~/lib/links"
import { formatExactCount } from "~/lib/stats"
import { findActiveWorkspace, useCurrentWorkspace } from "~/lib/workspaces"

/** The sort in the URL. The API lists tags by name, so that is the default. */
const TAG_TABLE = createDataTableSearch({ sort: { id: "tag", desc: false } })

export const Route = createFileRoute("/_authed/_dashboard/tags")({
  validateSearch: TAG_TABLE.schema.pick({ sort: true, order: true }),
  // Not awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient } }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.query(getTagsQuery(workspace.id)).catch(noop)
    }
  },
  component: TagsPage,
})

const column = createDataTableColumnHelper<TagItem>()

function TagsPage() {
  const workspace = useCurrentWorkspace()

  return workspace && <TagList workspaceId={workspace.id} />
}

interface TagListProps {
  workspaceId: string
}

function TagList({ workspaceId }: TagListProps) {
  const router = useRouter()
  const table = useDataTableRoute(TAG_TABLE, Route.useSearch())
  const tags = useQuery(getTagsQuery(workspaceId))
  // The state is read afresh on each render, so the rows key on the sort's own values.
  const { id: sortId, desc: sortDesc } = table.state.sort ?? {}
  const rows = useMemo(
    () => sortTags(tags.data ?? [], sortId ? { id: sortId, desc: sortDesc ?? false } : undefined),
    [tags.data, sortId, sortDesc],
  )
  const remove = useMutation(orpc.tags.delete.mutationOptions())
  const invalidate = useInvalidateLinks()
  const reportFailure = useConfirmFailure()

  const [dialog, setDialog] = useState<{ tag?: TagItem } | null>(null)
  const [deleting, setDeleting] = useState<TagItem | null>(null)

  // Built once: the menu only calls state setters, which never change.
  const columns = useMemo(
    () =>
      column.columns([
        column.display({
          id: "tag",
          header: "Tag",
          meta: { sortable: "ascending" },
          cell: ({ row }) => (
            <TableIdentityCell
              leading={
                <TagIcon data-tag-color={row.original.color} className="size-4 text-(--tag)" />
              }
              title={<DataTableRowLink>{row.original.name}</DataTableRowLink>}
            />
          ),
        }),
        column.display({
          id: "links",
          header: "Links",
          meta: { width: "5rem", align: "end", sortable: "descending" },
          cell: ({ row }) => (
            <TableNumberCell>{formatExactCount(row.original.linkCount)}</TableNumberCell>
          ),
        }),
        column.display({
          id: "createdAt",
          header: "Created",
          meta: { width: "8rem", align: "end", priority: "medium", sortable: "descending" },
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
          cell: ({ row: { original: tag } }) => (
            <TableActionsCell>
              <TableActionsMenu label={`Actions for ${tag.name}`}>
                <MenuItem onClick={() => setDialog({ tag })}>
                  <EditIcon />
                  Edit
                </MenuItem>
                <MenuSeparator />
                <MenuItem danger onClick={() => setDeleting(tag)}>
                  <DeleteIcon />
                  Delete
                </MenuItem>
              </TableActionsMenu>
            </TableActionsCell>
          ),
        }),
      ]),
    [],
  )

  async function deleteTag(tag: TagItem) {
    await remove.mutateAsync({ workspaceId, tagId: tag.id })
    await invalidate()
    toast.success("Tag deleted")
  }

  return (
    <Page width="narrow" className="mx-auto">
      <SectionHeader
        title="Tags"
        actions={
          <Button prefix={<PlusIcon />} onClick={() => setDialog({})}>
            New tag…
          </Button>
        }
      />

      <DataTable
        aria-label="Tags"
        columns={columns}
        data={rows}
        state={table.state}
        onStateChange={table.onStateChange}
        getRowId={tag => tag.id}
        getRowLabel={tag => tag.name}
        getRowHref={tag => router.buildLocation({ to: "/links", search: { tagId: tag.id } }).href}
        renderRowLink={<RouterRowLink />}
        format={formatExactCount}
        loading={tags.isPending}
        message={
          tags.isError ? (
            <TableMessage
              kind="error"
              title="Tags did not load"
              description={getErrorMessage(tags.error)}
              onRetry={() => void tags.refetch()}
            />
          ) : (
            <TableMessage
              kind="empty"
              icon={<TagIcon />}
              title="No tags yet"
              description="Tags group links, so the link list can filter by them."
            />
          )
        }
      />

      <TagDialog target={dialog} workspaceId={workspaceId} onClose={() => setDialog(null)} />

      <ConfirmItemDialog
        item={deleting}
        title="Delete this tag?"
        description={tag =>
          `${tag.name} comes off ${formatLinkCount(tag.linkCount)}. The links stay and keep redirecting.`
        }
        action="Delete tag"
        onClose={() => setDeleting(null)}
        onConfirm={deleteTag}
        onError={error => reportFailure(error, () => setDeleting(null))}
      />
    </Page>
  )
}
