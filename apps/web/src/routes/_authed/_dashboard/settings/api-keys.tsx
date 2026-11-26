import { hasRole } from "@slype/core/members"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { EmptyState } from "@underpin/ui/empty-state"
import { RelativeTime } from "@underpin/ui/relative-time"
import { SectionHeader } from "@underpin/ui/section-header"
import {
  Table,
  type TableColumn,
  TableBody,
  TableCell,
  TableIdentityCell,
  TableMessage,
  TableRow,
  TableSkeletonRow,
} from "@underpin/ui/table"
import { getErrorMessage } from "@underpin/utils"
import { useState } from "react"
import { toast } from "sonner"
import { HintBadge } from "~/components/hint-badge"
import { KeyIcon, PlusIcon } from "~/components/icons"
import { NewApiKeyDialog } from "~/components/settings/new-api-key-dialog"
import { orpc } from "~/lib/api"
import { getApiKeysQuery } from "~/lib/api-key-queries"
import { DISPLAY_LOCALE, formatShortDate, HOUR_CYCLE } from "~/lib/dates"
import { getDomainsQuery } from "~/lib/domain-queries"
import { getKeyLimitLabel } from "~/lib/domains"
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

// The key, its scopes, then the revoke button. The last two take their content's width, so a
// phone keeps the most room for the name.
const COLUMNS: TableColumn[] = [
  { width: "minmax(0,1fr)" },
  { width: "auto" },
  { width: "auto", align: "end", skeleton: false },
]

const SKELETON_ROWS = 2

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
        title="API keys"
        description="Keys let scripts use the REST API. Removing a member revokes the keys they created."
        actions={!!apiKeys.data?.length && newKeyButton}
      />

      <Table layout="list" aria-label="API keys" columns={COLUMNS}>
        <TableBody>
          {isPending &&
            Array.from({ length: SKELETON_ROWS }, (_, index) => (
              <TableSkeletonRow key={index} size="identity" index={index} />
            ))}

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
              description="Create a key to manage links and tags from a script."
              action={newKeyButton}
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
                      <RelativeTime
                        date={apiKey.createdAt}
                        locale={DISPLAY_LOCALE}
                        hourCycle={HOUR_CYCLE}
                      >
                        {formatShortDate(apiKey.createdAt)}
                      </RelativeTime>
                      {apiKey.createdBy && ` · ${apiKey.createdBy.name}`}
                    </>
                  }
                />

                <TableCell>
                  <HintBadge
                    label={
                      apiKey.scopes.length === 1 ? "1 scope" : `${apiKey.scopes.length} scopes`
                    }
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
                    Revoke
                  </Button>
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>

      <NewApiKeyDialog open={isDialogOpen} onOpenChange={setIsDialogOpen} />

      <ConfirmItemDialog
        item={keyToRevoke}
        title="Revoke API key"
        description={({ name }) =>
          `Anything that uses ${name} stops working at once. You can't undo this.`
        }
        action="Revoke API key"
        onClose={() => setKeyToRevoke(null)}
        onConfirm={handleRevoke}
        onError={error => toast.error(getErrorMessage(error))}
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
