import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { EmptyState } from "@underpin/ui/empty-state"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@underpin/ui/menu"
import { Page } from "@underpin/ui/page"
import { SectionHeader } from "@underpin/ui/section-header"
import { Skeleton } from "@underpin/ui/skeleton"
import { cn } from "@underpin/ui/variants"
import { getErrorMessage } from "@underpin/utils"
import { useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "~/components/confirm-dialog"
import {
  AlertIcon,
  DeleteIcon,
  EditIcon,
  MoreIcon,
  PlusIcon,
  RefreshIcon,
  TagIcon,
} from "~/components/icons"
import { TagDialog } from "~/components/links/tag-dialog"
import { ListRowText, ListSkeleton, ListTile } from "~/components/list-row"
import { ZonedTime } from "~/components/zoned-time"
import { orpc } from "~/lib/api"
import { tagsQuery, useInvalidateLinks, useRefreshStaleRows } from "~/lib/link-queries"
import { formatLinkCount, type TagItem } from "~/lib/links"
import { listRowClasses, listRowHoverClasses, rowLinkClasses } from "~/lib/list-row"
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

const SKELETON_ROWS = 4

function TagsPage() {
  const workspace = useCurrentWorkspace()

  if (!workspace) {
    return null
  }

  return <TagList workspaceId={workspace.id} />
}

interface TagListProps {
  workspaceId: string
}

function TagList({ workspaceId }: TagListProps) {
  const tags = useQuery(tagsQuery(workspaceId))
  const remove = useMutation(orpc.tags.delete.mutationOptions())
  const invalidate = useInvalidateLinks()
  const refreshStaleRows = useRefreshStaleRows()

  const [dialog, setDialog] = useState<{ tag?: TagItem } | null>(null)
  const [deleting, setDeleting] = useState<TagItem | null>(null)

  async function deleteTag(tag: TagItem) {
    await remove.mutateAsync({ workspaceId, tagId: tag.id })
    await invalidate()
    toast.success("Tag deleted")
  }

  function renderList() {
    if (tags.isPending) {
      return (
        <ListSkeleton
          rows={SKELETON_ROWS}
          label="Loading tags"
          detailClassName="w-16"
          trailing={
            <>
              <Skeleton className="h-3 w-12 shrink-0" />
              <Skeleton className="size-7 shrink-0 pointer-coarse:size-10" />
            </>
          }
        />
      )
    }

    // A failed refetch keeps `data`, so the rows already loaded stay on screen.
    if (!tags.data) {
      return (
        <Card>
          <EmptyState
            icon={<AlertIcon />}
            title="Tags did not load"
            description={getErrorMessage(tags.error)}
            action={
              <Button
                variant="secondary"
                prefix={<RefreshIcon />}
                onClick={() => void tags.refetch()}
              >
                Try again
              </Button>
            }
          />
        </Card>
      )
    }

    if (tags.data.length === 0) {
      return (
        <Card>
          <EmptyState
            icon={<TagIcon />}
            title="No tags yet"
            description="Tags group links, so the link list can filter by them."
          />
        </Card>
      )
    }

    return (
      <Card render={<ul />} divided>
        {tags.data.map(tag => (
          <li key={tag.id} className={cn(listRowClasses, listRowHoverClasses)}>
            <ListTile>
              <TagIcon />
            </ListTile>

            <ListRowText title={tag.name} detail={<ZonedTime date={tag.createdAt} />} />

            <Link to="/links" search={{ tagId: tag.id }} className={rowLinkClasses}>
              {formatLinkCount(tag.linkCount)}
            </Link>

            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Actions for ${tag.name}`}
                    prefix={<MoreIcon />}
                    className="shrink-0 pointer-coarse:size-10"
                  />
                }
              />

              <MenuContent align="end" label={`Actions for ${tag.name}`}>
                <MenuItem onClick={() => setDialog({ tag })}>
                  <EditIcon />
                  Edit
                </MenuItem>

                <MenuSeparator />

                <MenuItem danger onClick={() => setDeleting(tag)}>
                  <DeleteIcon />
                  Delete
                </MenuItem>
              </MenuContent>
            </Menu>
          </li>
        ))}
      </Card>
    )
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

      {renderList()}

      <TagDialog target={dialog} workspaceId={workspaceId} onClose={() => setDialog(null)} />

      <ConfirmDialog
        item={deleting}
        title="Delete this tag?"
        description={tag =>
          `${tag.name} comes off ${formatLinkCount(tag.linkCount)}. The links stay and keep redirecting.`
        }
        action="Delete tag"
        onClose={() => setDeleting(null)}
        onConfirm={deleteTag}
        onFailure={refreshStaleRows}
      />
    </Page>
  )
}
