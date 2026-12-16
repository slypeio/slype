import { hasRole } from "@slype/core/members"
import { noop, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { createDataTableActionsColumn, DataTable } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { DeleteIcon, KeyIcon, PlusIcon } from "@underpin/ui/icons"
import { useBelowSm, useMediaQuery } from "@underpin/ui/media"
import { MenuItem, MenuSeparator } from "@underpin/ui/menu"
import { Page } from "@underpin/ui/page"
import { RelativeTime } from "@underpin/ui/relative-time"
import { SectionHeader } from "@underpin/ui/section-header"
import { TableActionsMenu, TableCell, TableDateCell, TableMessage } from "@underpin/ui/table"
import { formatCount, getErrorMessage, keyBy } from "@underpin/utils"
import { useMemo, useState } from "react"
import { toast } from "sonner"
import { HintBadge } from "~/components/hint-badge"
import { BookIcon, EditIcon } from "~/components/icons"
import { ApiKeyCell, ApiKeyLabel } from "~/components/settings/api-key-cell"
import { ApiKeyDialog } from "~/components/settings/api-key-dialog"
import { ShortDate } from "~/components/short-date"
import { orpc } from "~/lib/api"
import { invalidateApiKeys, personalKeysQuery, type PersonalKey } from "~/lib/api-key-queries"
import { DISPLAY_LOCALE, HOUR_CYCLE } from "~/lib/dates"
import { useWorkspaces } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/account/api-keys")({
  loader: ({ context: { queryClient } }) => {
    void queryClient.query(personalKeysQuery).catch(noop)
  },
  component: PersonalKeysPage,
})

const column = createDataTableColumnHelper<PersonalKey>()

function PersonalKeysPage() {
  const queryClient = useQueryClient()
  const keys = useQuery(personalKeysQuery)
  const workspaces = useWorkspaces()
  const canCreate = workspaces.some(({ role }) => hasRole(role, "admin"))
  const revoke = useMutation(orpc.apiKeys.revokePersonal.mutationOptions())
  const [editor, setEditor] = useState<{ existing?: PersonalKey } | null>(null)
  const [keyToRevoke, setKeyToRevoke] = useState<PersonalKey | null>(null)
  const phone = useBelowSm()
  const compact = useMediaQuery("(max-width: 22rem)")
  const workspaceNames = useMemo(() => {
    const byId = keyBy(workspaces, workspace => workspace.id)
    return (grants: PersonalKey["grants"]) =>
      grants.map(({ workspaceId }) => byId[workspaceId]?.name ?? workspaceId).join(", ")
  }, [workspaces])

  const columns = useMemo(
    () =>
      column.columns([
        column.accessor("name", {
          header: "Name",
          cell: ({ row: { original } }) => (
            <ApiKeyCell name={original.name} prefix={original.prefix} />
          ),
        }),
        column.accessor("grants", {
          header: "Workspaces",
          meta: { width: "9rem", priority: "medium" },
          cell: ({ getValue }) => {
            const grants = getValue()
            return (
              <TableCell>
                <HintBadge
                  variant="outline"
                  label={formatCount(grants.length, "workspace")}
                  hint={workspaceNames(grants)}
                />
              </TableCell>
            )
          },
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
        column.accessor("lastUsedAt", {
          header: "Last used",
          meta: { width: compact ? "5.5rem" : "clamp(7rem, 20cqw, 9rem)" },
          cell: ({ row, getValue }) => {
            const date = getValue()
            return (
              <TableDateCell>
                {date ? (
                  <RelativeTime
                    date={date}
                    locale={DISPLAY_LOCALE}
                    hourCycle={HOUR_CYCLE}
                    agoStyle={phone ? "narrow" : "long"}
                  />
                ) : row.original.prefix ? (
                  "Never"
                ) : (
                  "Unknown"
                )}
              </TableDateCell>
            )
          },
        }),
        createDataTableActionsColumn<PersonalKey>(key => (
          <TableActionsMenu label={`Actions for ${key.name}`}>
            <MenuItem onClick={() => setEditor({ existing: key })}>
              <EditIcon /> Edit
            </MenuItem>
            <MenuSeparator />
            <MenuItem danger onClick={() => setKeyToRevoke(key)}>
              <DeleteIcon /> Revoke
            </MenuItem>
          </TableActionsMenu>
        )),
      ]),
    [compact, phone, workspaceNames],
  )

  async function handleRevoke({ id }: PersonalKey) {
    await revoke.mutateAsync({ apiKeyId: id })
    await invalidateApiKeys(queryClient)
    toast.success("API key revoked")
  }

  return (
    <Page width="narrow">
      <SectionHeader
        title="API keys"
        description="Manage personal keys across your workspaces."
        actions={
          <>
            <Button
              variant="secondary"
              prefix={<BookIcon />}
              render={
                <a
                  aria-label="API reference"
                  href="/api/v1/openapi.json"
                  target="_blank"
                  rel="noopener"
                />
              }
            >
              {!compact && (phone ? "Docs" : "API reference")}
            </Button>
            {canCreate && (
              <Button prefix={<PlusIcon />} disabled={!keys.data} onClick={() => setEditor({})}>
                New key…
              </Button>
            )}
          </>
        }
      />
      <DataTable
        aria-label="Personal API keys"
        size="identity"
        columns={columns}
        data={keys.data ?? []}
        getRowId={key => key.id}
        loading={keys.isPending}
        message={
          keys.isError && !keys.data ? (
            <TableMessage
              kind="error"
              title="API keys did not load"
              description={getErrorMessage(keys.error)}
              onRetry={() => void keys.refetch()}
            />
          ) : (
            <TableMessage
              kind="empty"
              icon={<KeyIcon />}
              title="No API keys yet"
              description={
                canCreate
                  ? "Use a separate key for each integration."
                  : "Only workspace admins can create keys."
              }
            />
          )
        }
      />
      {editor && <ApiKeyDialog existing={editor.existing} onClose={() => setEditor(null)} />}
      <ConfirmItemDialog
        item={keyToRevoke}
        title="Revoke API key?"
        description={({ name, prefix, grants }) => (
          <>
            <ApiKeyLabel name={name} prefix={prefix} /> will immediately lose access to{" "}
            {workspaceNames(grants)}. You can’t undo this.
          </>
        )}
        action="Revoke key"
        onClose={() => setKeyToRevoke(null)}
        onConfirm={handleRevoke}
        onError={error => toast.error(getErrorMessage(error))}
      />
    </Page>
  )
}
