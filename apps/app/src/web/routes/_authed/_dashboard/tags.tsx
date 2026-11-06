import { Button } from "@dirstack/ui/button"
import { Card } from "@dirstack/ui/card"
import { EmptyState } from "@dirstack/ui/empty-state"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@dirstack/ui/menu"
import { Page } from "@dirstack/ui/page"
import { SectionHeader } from "@dirstack/ui/section-header"
import { Skeleton } from "@dirstack/ui/skeleton"
import { getErrorMessage } from "@dirstack/utils"
import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "~/web/components/confirm-dialog"
import {
  AlertIcon,
  DeleteIcon,
  EditIcon,
  MoreIcon,
  PlusIcon,
  RefreshIcon,
  TagIcon,
} from "~/web/components/icons"
import { TagDialog } from "~/web/components/links/tag-dialog"
import { orpc } from "~/web/lib/api"
import { tagsQuery, useInvalidateLinks, useRefreshStaleRows } from "~/web/lib/link-queries"
import { formatLinkCount, type TagItem } from "~/web/lib/links"
import { useCurrentWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/tags")({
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

function TagList({ workspaceId }: { workspaceId: string }) {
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
        <Card divided aria-busy aria-label="Loading tags">
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <div key={index} className="flex items-center justify-between gap-4 px-4 py-3">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-4 w-16" />
            </div>
          ))}
        </Card>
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
          <li
            key={tag.id}
            className="flex items-center gap-4 px-4 py-2.5 transition-colors duration-150 ease-out-expo hover:bg-fill-subtle"
          >
            <span className="min-w-0 flex-1 truncate font-medium text-copy text-ink">
              {tag.name}
            </span>

            <Link
              to="/links"
              search={{ tagId: tag.id }}
              className="shrink-0 text-copy text-ink-muted tabular-nums hover:text-ink hover:underline"
            >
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
    <Page width="narrow">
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
