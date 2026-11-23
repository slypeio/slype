import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { DataTable, DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { MenuItem, MenuSeparator } from "@underpin/ui/menu"
import { Page } from "@underpin/ui/page"
import { RelativeTime } from "@underpin/ui/relative-time"
import { RouterRowLink } from "@underpin/ui/router"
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
import { DeleteIcon, EditIcon, PlusIcon, TagIcon } from "~/components/icons"
import { TagDialog } from "~/components/links/tag-dialog"
import { orpc } from "~/lib/api"
import { DISPLAY_LOCALE, formatShortDate, HOUR_CYCLE } from "~/lib/dates"
import { tagsQuery, useConfirmFailure, useInvalidateLinks } from "~/lib/link-queries"
import { formatLinkCount, type TagItem } from "~/lib/links"
import { formatCount } from "~/lib/stats"
import { findActiveWorkspace, useCurrentWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/tags")({
  // Not awaited, so a click navigates at once and the page reads the warm cache.
  loader: ({ context: { queryClient } }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace) {
      void queryClient.prefetchQuery(tagsQuery(workspace.id))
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
  const tags = useQuery(tagsQuery(workspaceId))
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
          cell: ({ row }) => (
            <TableIdentityCell
              leading={<TagIcon className="size-4 text-ink-muted" />}
              title={<DataTableRowLink>{row.original.name}</DataTableRowLink>}
            />
          ),
        }),
        column.display({
          id: "links",
          header: "Links",
          meta: { width: "5rem", align: "end" },
          cell: ({ row }) => (
            <TableNumberCell>{formatCount(row.original.linkCount)}</TableNumberCell>
          ),
        }),
        column.display({
          id: "createdAt",
          header: "Created",
          meta: { width: "6.5rem", align: "end", priority: "medium" },
          cell: ({ row }) => (
            <TableDateCell>
              <RelativeTime
                date={row.original.createdAt}
                locale={DISPLAY_LOCALE}
                hourCycle={HOUR_CYCLE}
              >
                {formatShortDate(row.original.createdAt)}
              </RelativeTime>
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
        data={tags.data ?? []}
        getRowId={tag => tag.id}
        getRowLabel={tag => tag.name}
        getRowHref={tag => router.buildLocation({ to: "/links", search: { tagId: tag.id } }).href}
        renderRowLink={<RouterRowLink />}
        format={formatCount}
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
