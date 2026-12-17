import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { DeleteIcon } from "@underpin/ui/icons"
import { MenuItem } from "@underpin/ui/menu"
import {
  TableActionsCell,
  TableActionsMenu,
  TableCell,
  TableIdentityCell,
  TableMessage,
  TableRow,
} from "@underpin/ui/table"
import { getErrorMessage } from "@underpin/utils"
import { useState } from "react"
import { toast } from "sonner"
import { HintBadge } from "~/components/hint-badge"
import { PlugIcon } from "~/components/icons"
import { SettingsTable } from "~/components/settings/settings-table"
import { ShortDate } from "~/components/short-date"
import { getAppPermission } from "~/lib/app-permissions"
import { invalidateConnectedApps, type PersonalApp } from "~/lib/connected-apps"
import { getDomainsQuery } from "~/lib/domain-queries"
import { getKeyLimitLabel } from "~/lib/domains"

type AppAccess = Pick<PersonalApp, "id" | "name" | "createdAt"> &
  PersonalApp["grants"][number] & {
    workspaceName: string
    ownerName?: string
  }

function AppPermissions({ access }: { access: AppAccess }) {
  const { workspaceId, domainId, scopes } = access
  const domains = useQuery({ ...getDomainsQuery(workspaceId), enabled: !!domainId })
  const domain = getKeyLimitLabel(domainId, domains.data ?? [])
  const permissions = scopes.map(scope => getAppPermission(scope, domainId))
  const canWrite = scopes.some(scope => scope.endsWith(":write"))
  const canRead = scopes.some(scope => scope.endsWith(":read"))

  return (
    <HintBadge
      variant="outline"
      label={canWrite ? (canRead ? "Read and write" : "Write") : "Read only"}
      hint={`${domain} · ${permissions.join(", ")}`}
    />
  )
}

interface ConnectedAppsProps {
  query: UseQueryResult<unknown[]>
  rows: AppAccess[]
  onRemove: (id: string, workspaceId: string) => Promise<unknown>
  onRevoke?: (id: string) => Promise<unknown>
}

interface Removal {
  access: AppAccess
  workspaces?: string[]
}

export function ConnectedApps({ query, rows, onRemove, onRevoke }: ConnectedAppsProps) {
  const queryClient = useQueryClient()
  const [removal, setRemoval] = useState<Removal | null>(null)

  async function handleRemove({ access, workspaces }: Removal) {
    if (workspaces && onRevoke) {
      await onRevoke(access.id)
    } else {
      await onRemove(access.id, access.workspaceId)
    }
    await invalidateConnectedApps(queryClient)
    toast.success(workspaces ? "App disconnected" : "Workspace access removed")
  }

  return (
    <>
      <SettingsTable aria-label="Connected apps" isPending={query.isPending} skeletonRows={2}>
        {query.isError && !query.data && (
          <TableMessage
            kind="error"
            title="Connected apps did not load"
            description={getErrorMessage(query.error)}
            onRetry={() => void query.refetch()}
          />
        )}
        {query.data && !rows.length && (
          <TableMessage
            kind="empty"
            icon={<PlugIcon />}
            title="No connected apps"
            description={
              onRevoke
                ? "Start a connection from the app you want to use."
                : "No apps have access to this workspace."
            }
          />
        )}
        {rows.map(access => {
          const detail = access.ownerName
            ? `Connected by ${access.ownerName}`
            : access.workspaceName
          return (
            <TableRow key={`${access.id}:${access.workspaceId}`} size="identity">
              <TableIdentityCell
                title={<bdi>{access.name}</bdi>}
                detail={
                  <>
                    {detail} · <ShortDate date={access.createdAt} />
                  </>
                }
              />
              <TableCell>
                <AppPermissions access={access} />
              </TableCell>
              <TableActionsCell>
                <TableActionsMenu label={`Actions for ${access.name}, ${detail}`}>
                  <MenuItem danger onClick={() => setRemoval({ access })}>
                    <DeleteIcon /> Remove workspace access
                  </MenuItem>
                  {onRevoke && (
                    <MenuItem
                      danger
                      onClick={() =>
                        setRemoval({
                          access,
                          workspaces: rows
                            .filter(row => row.id === access.id)
                            .map(row => row.workspaceName),
                        })
                      }
                    >
                      <PlugIcon /> Revoke connection
                    </MenuItem>
                  )}
                </TableActionsMenu>
              </TableActionsCell>
            </TableRow>
          )
        })}
      </SettingsTable>

      <ConfirmItemDialog
        item={removal}
        title={({ workspaces }) => (workspaces ? "Revoke connection?" : "Remove workspace access?")}
        description={({ access, workspaces }) => (
          <>
            <strong>
              <bdi>{access.name}</bdi>
            </strong>
            {access.ownerName && <> (connected by {access.ownerName})</>} will lose access to{" "}
            {workspaces ? workspaces.join(", ") : access.workspaceName} immediately.
            {!workspaces && " Access to other workspaces stays the same."}
          </>
        )}
        action={({ workspaces }) => (workspaces ? "Revoke connection" : "Remove access")}
        onClose={() => setRemoval(null)}
        onConfirm={handleRemove}
        onError={error => toast.error(getErrorMessage(error))}
      />
    </>
  )
}
