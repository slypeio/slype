import { Button } from "@dirstack/ui/button"
import { Card } from "@dirstack/ui/card"
import { useDialogValue } from "@dirstack/ui/dialog"
import { EmptyState } from "@dirstack/ui/empty-state"
import { SectionHeader } from "@dirstack/ui/section-header"
import { formatDate, getErrorMessage } from "@dirstack/utils"
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { toast } from "sonner"
import { hasRole } from "~/shared/members"
import { KeyIcon, PlusIcon } from "~/web/components/icons"
import { ConfirmDialog } from "~/web/components/settings/confirm-dialog"
import { NewApiKeyDialog } from "~/web/components/settings/new-api-key-dialog"
import { orpc } from "~/web/lib/api"
import { getDomainsQuery } from "~/web/lib/domain-queries"
import { useActiveWorkspace } from "~/web/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings/api-keys")({
  component: ApiKeysPage,
})

interface KeyToRevoke {
  id: string
  name: string
}

function ApiKeysList() {
  const workspace = useActiveWorkspace()
  const options = orpc.apiKeys.list.queryOptions({ input: { workspaceId: workspace.id } })
  const { data: apiKeys } = useSuspenseQuery(options)
  const { data: domains } = useSuspenseQuery(getDomainsQuery(workspace.id))
  const queryClient = useQueryClient()
  const revoke = useMutation(orpc.apiKeys.revoke.mutationOptions())
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [keyToRevoke, setKeyToRevoke] = useState<KeyToRevoke>()
  const shownKeyToRevoke = useDialogValue(keyToRevoke)

  function getLimitLabel(domainId: string | null) {
    const hostname = domains.find(({ id }) => id === domainId)?.hostname

    return hostname ?? "All domains"
  }

  function handleRevoke() {
    if (!keyToRevoke) {
      return
    }

    revoke.mutate(
      { workspaceId: workspace.id, apiKeyId: keyToRevoke.id },
      {
        onSuccess: async () => {
          setKeyToRevoke(undefined)
          await queryClient.invalidateQueries({ queryKey: options.queryKey })
          toast.success("API key revoked")
        },
        onError: error => toast.error(getErrorMessage(error)),
      },
    )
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
        title="API keys"
        description="Keys let scripts use the REST API. Removing a member revokes the keys they created."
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
            <div key={apiKey.id} className="flex items-center gap-3 px-4 py-3 md:px-5">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate font-medium text-sm">{apiKey.name}</span>
                <span className="truncate font-mono text-ink-muted text-xs">
                  {apiKey.scopes.join(", ")}
                </span>
                <span className="truncate text-ink-muted text-xs">
                  {getLimitLabel(apiKey.domainId)}, created {formatDate(apiKey.createdAt)}
                  {apiKey.createdBy && ` by ${apiKey.createdBy.name}`}
                </span>
              </div>

              <Button variant="secondary" tone="danger" onClick={() => setKeyToRevoke(apiKey)}>
                Revoke
              </Button>
            </div>
          ))}
        </Card>
      )}

      <NewApiKeyDialog open={isDialogOpen} onOpenChange={setIsDialogOpen} />

      <ConfirmDialog
        open={!!keyToRevoke}
        title={`Revoke ${shownKeyToRevoke?.name ?? "API key"}`}
        description="Anything that uses this key stops working at once. You can't undo this."
        confirmLabel="Revoke API key"
        isPending={revoke.isPending}
        onOpenChange={open => !open && setKeyToRevoke(undefined)}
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

  return <ApiKeysList />
}
