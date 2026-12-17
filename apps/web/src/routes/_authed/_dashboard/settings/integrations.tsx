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
import { TableActionsMenu, TableCell, TableDateCell } from "@underpin/ui/table"
import { formatCount, getErrorMessage } from "@underpin/utils"
import { useMemo, useState } from "react"
import { toast } from "sonner"
import { HintBadge } from "~/components/hint-badge"
import { ApiKeyCell, ApiKeyLabel, ApiKeyTableMessage } from "~/components/settings/api-key-cell"
import { ConnectedApps } from "~/components/settings/connected-apps"
import { ShortDate } from "~/components/short-date"
import { orpc } from "~/lib/api"
import { getApiKeysQuery, invalidateApiKeys, type WorkspaceKey } from "~/lib/api-key-queries"
import { getWorkspaceAppsQuery } from "~/lib/connected-apps"
import { getDomainsQuery } from "~/lib/domain-queries"
import { getKeyLimitLabel } from "~/lib/domains"
import { findActiveWorkspace, useActiveWorkspace } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings/integrations")({
  loader: ({ context: { queryClient } }) => {
    const workspace = findActiveWorkspace(queryClient)

    // A refused prefetch for a member would reload the workspace list.
    if (workspace && hasRole(workspace.role, "admin")) {
      void queryClient.query(getApiKeysQuery(workspace.id)).catch(noop)
      void queryClient.query(getWorkspaceAppsQuery(workspace.id)).catch(noop)
      void queryClient.query(getDomainsQuery(workspace.id)).catch(noop)
    }
  },
  component: IntegrationsPage,
})

interface KeyRow extends WorkspaceKey {
  ownerName: string
  domainLabel: string
}

const column = createDataTableColumnHelper<KeyRow>()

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

  const rows = useMemo(() => {
    const domainList = domains.data
    if (!domainList || !apiKeys.data) {
      return []
    }

    return apiKeys.data.map(key => ({
      ...key,
      ownerName: key.createdBy?.name ?? "No recorded owner",
      domainLabel: getKeyLimitLabel(key.domainId, domainList),
    }))
  }, [apiKeys.data, domains.data])

  const columns = useMemo(
    () =>
      column.columns([
        column.accessor("name", {
          header: "Name",
          cell: ({ row: { original } }) => (
            <ApiKeyCell
              name={original.name}
              prefix={original.prefix}
              domain={original.domainLabel}
            />
          ),
        }),
        column.accessor("ownerName", {
          header: "Owner",
          meta: { width: "9rem", priority: "medium" },
          cell: ({ getValue }) => <TableCell>{getValue()}</TableCell>,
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
          cell: ({ row: { original: key } }) => (
            <TableCell>
              <HintBadge
                variant="outline"
                label={formatCount(key.scopes.length, "scope")}
                hint={`${key.ownerName} · ${key.domainLabel} · ${key.scopes.join(", ")}`}
              />
            </TableCell>
          ),
        }),
        createDataTableActionsColumn<KeyRow>(key => (
          <TableActionsMenu label={`Actions for ${key.name}`}>
            <MenuItem danger onClick={() => setKeyToRevoke(key)}>
              <DeleteIcon /> Remove access
            </MenuItem>
          </TableActionsMenu>
        )),
      ]),
    [],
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
        data={rows}
        getRowId={key => key.id}
        loading={isPending}
        message={
          <ApiKeyTableMessage
            error={error}
            onRetry={() => void Promise.all([apiKeys.refetch(), domains.refetch()])}
            emptyDescription="Choose this workspace when you create or edit a personal key."
          />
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

function WorkspaceAppsList() {
  const workspace = useActiveWorkspace()
  const apps = useQuery(getWorkspaceAppsQuery(workspace.id))
  const revoke = useMutation(orpc.oauth.revoke.mutationOptions())
  const rows = apps.data?.map(app => ({
    ...app,
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    ownerName: app.createdBy?.name ?? "Unknown owner",
  }))

  return (
    <>
      <SectionHeader
        size="card"
        title="Connected apps"
        description="Removing access here affects only this workspace."
        actions={
          <Button variant="secondary" render={<Link to="/account/connected-apps" />}>
            My connected apps
          </Button>
        }
      />
      <ConnectedApps
        query={apps}
        rows={rows ?? []}
        onRemove={id => revoke.mutateAsync({ id, workspaceId: workspace.id })}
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

  return (
    <>
      <ApiKeysList />
      <WorkspaceAppsList />
    </>
  )
}
