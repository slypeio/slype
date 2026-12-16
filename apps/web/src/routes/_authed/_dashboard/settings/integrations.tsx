import { hasRole } from "@slype/core/members"
import { noop, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { createDataTableActionsColumn, DataTable } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { EmptyState } from "@underpin/ui/empty-state"
import { DeleteIcon, KeyIcon } from "@underpin/ui/icons"
import { MenuItem } from "@underpin/ui/menu"
import { SectionHeader } from "@underpin/ui/section-header"
import { TableActionsMenu, TableCell, TableDateCell, TableMessage } from "@underpin/ui/table"
import { formatCount, getErrorMessage } from "@underpin/utils"
import { useMemo, useState } from "react"
import { toast } from "sonner"
import { HintBadge } from "~/components/hint-badge"
import { ApiKeyCell, ApiKeyLabel } from "~/components/settings/api-key-cell"
import { ShortDate } from "~/components/short-date"
import { orpc } from "~/lib/api"
import { getApiKeysQuery, invalidateApiKeys, type WorkspaceKey } from "~/lib/api-key-queries"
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

const column = createDataTableColumnHelper<WorkspaceKey>()

function ApiKeysList() {
  const workspace = useActiveWorkspace()
  const apiKeys = useQuery(getApiKeysQuery(workspace.id))
  const domains = useQuery(getDomainsQuery(workspace.id))
  // A key's row names its domain, so the rows wait for both lists. A failed refetch keeps the rows.
  const isPending = apiKeys.isPending || domains.isPending
  const error = apiKeys.data && domains.data ? null : (apiKeys.error ?? domains.error)
  const queryClient = useQueryClient()
  const revoke = useMutation(orpc.apiKeys.revoke.mutationOptions())
  const [keyToRevoke, setKeyToRevoke] = useState<WorkspaceKey | null>(null)

  async function handleRevoke({ id }: WorkspaceKey) {
    await revoke.mutateAsync({ workspaceId: workspace.id, apiKeyId: id })
    await invalidateApiKeys(queryClient)
    toast.success("Workspace access removed")
  }

  const columns = useMemo(
    () =>
      column.columns([
        column.accessor("name", {
          header: "Name",
          cell: ({ row: { original } }) => (
            <ApiKeyCell
              name={original.name}
              prefix={original.prefix}
              domain={getKeyLimitLabel(original.domainId, domains.data ?? [])}
            />
          ),
        }),
        column.accessor("createdBy", {
          header: "Owner",
          meta: { width: "9rem", priority: "medium" },
          cell: ({ getValue }) => (
            <TableCell>
              <span className="truncate">{getValue()?.name ?? "No recorded owner"}</span>
            </TableCell>
          ),
        }),
        column.accessor("createdAt", {
          header: "Created",
          meta: { width: "8rem", priority: "medium" },
          cell: ({ getValue }) => (
            <TableDateCell>
              <ShortDate date={getValue()} />
            </TableDateCell>
          ),
        }),
        column.accessor("scopes", {
          header: "Access",
          meta: { width: "7rem" },
          cell: ({ row: { original: key } }) => {
            const domain = getKeyLimitLabel(key.domainId, domains.data ?? [])
            return (
              <TableCell>
                <HintBadge
                  variant="outline"
                  label={formatCount(key.scopes.length, "scope")}
                  hint={`${key.createdBy?.name ?? "No recorded owner"} · ${domain} · ${key.scopes.join(", ")}`}
                />
              </TableCell>
            )
          },
        }),
        createDataTableActionsColumn<WorkspaceKey>(key => (
          <TableActionsMenu label={`Actions for ${key.name}`}>
            <MenuItem danger onClick={() => setKeyToRevoke(key)}>
              <DeleteIcon /> Remove access
            </MenuItem>
          </TableActionsMenu>
        )),
      ]),
    [domains.data],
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
        actions={
          <Button variant="secondary" render={<Link to="/account/api-keys" />}>
            My API keys
          </Button>
        }
      />

      <DataTable
        aria-label="API keys"
        size="identity"
        columns={columns}
        data={domains.data ? (apiKeys.data ?? []) : []}
        getRowId={key => key.id}
        loading={isPending}
        message={
          error ? (
            <TableMessage
              kind="error"
              title="API keys did not load"
              description={getErrorMessage(error)}
              onRetry={() => void Promise.all([apiKeys.refetch(), domains.refetch()])}
            />
          ) : (
            <TableMessage
              kind="empty"
              icon={<KeyIcon />}
              title="No API keys yet"
              description="Choose this workspace when you create or edit a personal key."
            />
          )
        }
      />

      <ConfirmItemDialog
        item={keyToRevoke}
        title="Remove workspace access?"
        description={({ name, prefix }) => (
          <>
            <ApiKeyLabel name={name} prefix={prefix} /> will immediately lose access to{" "}
            {workspace.name}. Access to other workspaces stays the same.
          </>
        )}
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
