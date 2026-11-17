import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { EmptyState } from "@underpin/ui/empty-state"
import { SectionHeader } from "@underpin/ui/section-header"
import { Skeleton } from "@underpin/ui/skeleton"
import { hasRole } from "@wend/core/members"
import { Suspense, useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "~/components/confirm-dialog"
import { HintBadge } from "~/components/hint-badge"
import { KeyIcon, PlusIcon } from "~/components/icons"
import { ListRowText, ListSkeleton, ListTile } from "~/components/list-row"
import { NewApiKeyDialog } from "~/components/settings/new-api-key-dialog"
import { ZonedTime } from "~/components/zoned-time"
import { orpc } from "~/lib/api"
import { getApiKeysQuery } from "~/lib/api-key-queries"
import { getDomainsQuery } from "~/lib/domain-queries"
import { getKeyLimitLabel } from "~/lib/domains"
import { listRowClasses } from "~/lib/list-row"
import { findActiveWorkspace, useActiveWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings/api-keys")({
  // Not awaited, so a click navigates at once and the page reads the warm cache. A plain member
  // has no access, and a refused prefetch would reload the workspace list for nothing.
  loader: ({ context: { queryClient } }) => {
    const workspace = findActiveWorkspace(queryClient)

    if (workspace && hasRole(workspace.role, "admin")) {
      void queryClient.prefetchQuery(getApiKeysQuery(workspace.id))
      void queryClient.prefetchQuery(getDomainsQuery(workspace.id))
    }
  },
  component: ApiKeysPage,
})

const TITLE = "API keys"
const DESCRIPTION =
  "Keys let scripts use the REST API. Removing a member revokes the keys they created."

interface KeyToRevoke {
  id: string
  name: string
}

function ApiKeysSkeleton() {
  return (
    <>
      <SectionHeader size="card" title={TITLE} description={DESCRIPTION} />

      <ListSkeleton
        rows={2}
        label="Loading API keys"
        detailClassName="w-56"
        trailing={
          <>
            <Skeleton className="h-5 w-16 shrink-0" />
            <Skeleton className="h-7 w-16 shrink-0" />
          </>
        }
      />
    </>
  )
}

function ApiKeysList() {
  const workspace = useActiveWorkspace()
  const options = getApiKeysQuery(workspace.id)
  const { data: apiKeys } = useSuspenseQuery(options)
  const { data: domains } = useSuspenseQuery(getDomainsQuery(workspace.id))
  const queryClient = useQueryClient()
  const revoke = useMutation(orpc.apiKeys.revoke.mutationOptions())
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [keyToRevoke, setKeyToRevoke] = useState<KeyToRevoke | null>(null)

  async function handleRevoke({ id }: KeyToRevoke) {
    await revoke.mutateAsync({ workspaceId: workspace.id, apiKeyId: id })
    await queryClient.invalidateQueries({ queryKey: options.queryKey })
    toast.success("API key revoked")
  }

  const newKeyButton = (
    <Button variant="secondary" prefix={<PlusIcon />} onClick={() => setIsDialogOpen(true)}>
      New API key…
    </Button>
  )

  return (
    <>
      <SectionHeader
        size="card"
        title={TITLE}
        description={DESCRIPTION}
        actions={apiKeys.length > 0 && newKeyButton}
      />

      {apiKeys.length === 0 ? (
        <Card>
          <EmptyState
            icon={<KeyIcon />}
            title="No API keys yet"
            description="Create a key to manage links and tags from a script."
            action={newKeyButton}
          />
        </Card>
      ) : (
        <Card divided>
          {apiKeys.map(apiKey => (
            <div key={apiKey.id} className={listRowClasses}>
              <ListTile>
                <KeyIcon />
              </ListTile>

              <ListRowText
                title={apiKey.name}
                detail={
                  <>
                    {getKeyLimitLabel(apiKey.domainId, domains)} ·{" "}
                    <ZonedTime date={apiKey.createdAt} />
                    {apiKey.createdBy && ` · ${apiKey.createdBy.name}`}
                  </>
                }
              />

              <HintBadge
                label={apiKey.scopes.length === 1 ? "1 scope" : `${apiKey.scopes.length} scopes`}
                hint={apiKey.scopes.join(", ")}
                variant="outline"
              />

              <Button
                variant="secondary"
                tone="danger"
                size="sm"
                onClick={() => setKeyToRevoke(apiKey)}
              >
                Revoke
              </Button>
            </div>
          ))}
        </Card>
      )}

      <NewApiKeyDialog open={isDialogOpen} onOpenChange={setIsDialogOpen} />

      <ConfirmDialog
        item={keyToRevoke}
        title="Revoke API key"
        description={({ name }) =>
          `Anything that uses ${name} stops working at once. You can't undo this.`
        }
        action="Revoke API key"
        onClose={() => setKeyToRevoke(null)}
        onConfirm={handleRevoke}
      />
    </>
  )
}

function ApiKeysPage() {
  const workspace = useActiveWorkspace()

  if (!hasRole(workspace.role, "admin")) {
    return (
      <Card>
        <EmptyState
          icon={<KeyIcon />}
          title="Only admins manage API keys"
          description="Ask an admin of this workspace if you need one."
        />
      </Card>
    )
  }

  return (
    <Suspense fallback={<ApiKeysSkeleton />}>
      <ApiKeysList />
    </Suspense>
  )
}
