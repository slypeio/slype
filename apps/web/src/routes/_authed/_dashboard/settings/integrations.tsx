import { hasRole } from "@slype/core/members"
import { noop, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { EmptyState } from "@underpin/ui/empty-state"
import { KeyIcon } from "@underpin/ui/icons"
import { SectionHeader } from "@underpin/ui/section-header"
import { TableCell, TableIdentityCell, TableMessage, TableRow } from "@underpin/ui/table"
import { formatCount, getErrorMessage } from "@underpin/utils"
import { useState } from "react"
import { toast } from "sonner"
import { HintBadge } from "~/components/hint-badge"
import { SettingsTable } from "~/components/settings/settings-table"
import { ShortDate } from "~/components/short-date"
import { orpc } from "~/lib/api"
import { getApiKeysQuery, invalidateApiKeys } from "~/lib/api-key-queries"
import { getDomainsQuery } from "~/lib/domain-queries"
import { getKeyLimitLabel } from "~/lib/domains"
import { findActiveWorkspace, useActiveWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings/integrations")({
  loader: ({ context: { queryClient } }) => {
    const workspace = findActiveWorkspace(queryClient)

    // A refused prefetch for a member would reload the workspace list.
    if (workspace && hasRole(workspace.role, "admin")) {
      void queryClient.query(getApiKeysQuery(workspace.id)).catch(noop)
      void queryClient.query(getDomainsQuery(workspace.id)).catch(noop)
    }
  },
  component: IntegrationsPage,
})

interface KeyToRevoke {
  id: string
  name: string
}

function ApiKeysList() {
  const workspace = useActiveWorkspace()
  const options = getApiKeysQuery(workspace.id)
  const apiKeys = useQuery(options)
  const domains = useQuery(getDomainsQuery(workspace.id))
  // A key's row names its domain, so the rows wait for both lists. A failed refetch keeps the rows.
  const isPending = apiKeys.isPending || domains.isPending
  const error = apiKeys.data && domains.data ? null : (apiKeys.error ?? domains.error)
  const queryClient = useQueryClient()
  const revoke = useMutation(orpc.apiKeys.revoke.mutationOptions())
  const [keyToRevoke, setKeyToRevoke] = useState<KeyToRevoke | null>(null)

  async function handleRevoke({ id }: KeyToRevoke) {
    await revoke.mutateAsync({ workspaceId: workspace.id, apiKeyId: id })
    await invalidateApiKeys(queryClient)
    toast.success("Workspace access removed")
  }

  const accountLink = (
    <Button variant="secondary" render={<Link to="/account/api-keys" />}>
      My API keys
    </Button>
  )

  return (
    <>
      <SectionHeader
        size="card"
        title="API keys"
        description={
          apiKeys.data?.some(key => !key.createdBy)
            ? "To replace a key without an owner, create a personal key, update the script, then remove the old key."
            : "Removing a key here ends its access to this workspace only."
        }
        actions={!!apiKeys.data?.length && accountLink}
      />

      <SettingsTable aria-label="API keys" isPending={isPending} skeletonRows={2}>
        {error && (
          <TableMessage
            kind="error"
            title="API keys did not load"
            description={getErrorMessage(error)}
            onRetry={() => void Promise.all([apiKeys.refetch(), domains.refetch()])}
          />
        )}

        {domains.data && apiKeys.data?.length === 0 && (
          <TableMessage
            kind="empty"
            icon={<KeyIcon />}
            title="No API keys yet"
            description="Choose this workspace when you create or edit a personal key."
            action={accountLink}
          />
        )}

        {domains.data &&
          apiKeys.data?.map(apiKey => (
            <TableRow key={apiKey.id} size="identity">
              <TableIdentityCell
                leading={<KeyIcon className="size-4 text-ink-muted" />}
                title={apiKey.name}
                detail={
                  <>
                    {getKeyLimitLabel(apiKey.domainId, domains.data)} ·{" "}
                    <ShortDate date={apiKey.createdAt} /> ·{" "}
                    {apiKey.createdBy?.name ?? "No recorded owner"}
                  </>
                }
              />

              <TableCell>
                <HintBadge
                  label={formatCount(apiKey.scopes.length, "scope")}
                  hint={apiKey.scopes.join(", ")}
                  variant="outline"
                />
              </TableCell>

              <TableCell align="end">
                <Button
                  variant="secondary"
                  tone="danger"
                  size="sm"
                  onClick={() => setKeyToRevoke(apiKey)}
                >
                  Remove
                </Button>
              </TableCell>
            </TableRow>
          ))}
      </SettingsTable>

      <ConfirmItemDialog
        item={keyToRevoke}
        title="Remove workspace access"
        description={({ name }) =>
          `${name} loses access to ${workspace.name} immediately. Access to other workspaces stays the same.`
        }
        action="Remove access"
        onClose={() => setKeyToRevoke(null)}
        onConfirm={handleRevoke}
        onError={error => toast.error(getErrorMessage(error))}
      />
    </>
  )
}

function IntegrationsPage() {
  const workspace = useActiveWorkspace()

  if (!hasRole(workspace.role, "admin")) {
    return (
      <Card>
        <EmptyState
          icon={<KeyIcon />}
          title="Only admins manage integrations"
          description="Ask an admin to review access to this workspace."
        />
      </Card>
    )
  }

  return <ApiKeysList />
}
