import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Page } from "@underpin/ui/page"
import { SectionHeader } from "@underpin/ui/section-header"
import { TableMessage } from "@underpin/ui/table"
import { getErrorMessage } from "@underpin/utils"
import { useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "~/components/confirm-dialog"
import { PlusIcon, RefreshIcon, TagIcon } from "~/components/icons"
import { TagDialog } from "~/components/links/tag-dialog"
import { TagTable } from "~/components/links/tag-table"
import { orpc } from "~/lib/api"
import { tagsQuery, useInvalidateLinks, useRefreshStaleRows } from "~/lib/link-queries"
import { formatLinkCount, type TagItem } from "~/lib/links"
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

  function renderMessage() {
    if (tags.isError) {
      return (
        <TableMessage
          kind="error"
          title="Tags did not load"
          description={getErrorMessage(tags.error)}
          action={
            <Button
              variant="secondary"
              size="sm"
              prefix={<RefreshIcon />}
              onClick={() => void tags.refetch()}
            >
              Try again
            </Button>
          }
        />
      )
    }

    return (
      <TableMessage
        kind="empty"
        icon={<TagIcon />}
        title="No tags yet"
        description="Tags group links, so the link list can filter by them."
      />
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

      <TagTable
        tags={tags.data}
        loading={tags.isPending}
        message={renderMessage()}
        onEdit={tag => setDialog({ tag })}
        onDelete={setDeleting}
      />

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
