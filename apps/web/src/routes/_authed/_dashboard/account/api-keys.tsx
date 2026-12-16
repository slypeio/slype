import { hasRole } from "@slype/core/members"
import { noop, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { ConfirmItemDialog } from "@underpin/ui/confirm-dialog"
import { Heading } from "@underpin/ui/heading"
import { KeyIcon, PlusIcon } from "@underpin/ui/icons"
import { Page } from "@underpin/ui/page"
import { SectionHeader } from "@underpin/ui/section-header"
import { TableCell, TableIdentityCell, TableMessage, TableRow } from "@underpin/ui/table"
import { formatCount, getErrorMessage } from "@underpin/utils"
import { useState } from "react"
import { toast } from "sonner"
import { ApiKeyDialog } from "~/components/settings/api-key-dialog"
import { SettingsTable } from "~/components/settings/settings-table"
import { ShortDate } from "~/components/short-date"
import { orpc } from "~/lib/api"
import { invalidateApiKeys, personalKeysQuery, type PersonalKey } from "~/lib/api-key-queries"
import { useWorkspaces } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/account/api-keys")({
  loader: ({ context: { queryClient } }) => {
    void queryClient.query(personalKeysQuery).catch(noop)
  },
  component: PersonalKeysPage,
})

function PersonalKeysPage() {
  const queryClient = useQueryClient()
  const keys = useQuery(personalKeysQuery)
  const workspaces = useWorkspaces()
  const canCreate = workspaces.some(({ role }) => hasRole(role, "admin"))
  const revoke = useMutation(orpc.apiKeys.revokePersonal.mutationOptions())
  const [editor, setEditor] = useState<{ existing?: PersonalKey } | null>(null)
  const [keyToRevoke, setKeyToRevoke] = useState<PersonalKey | null>(null)

  async function handleRevoke({ id }: PersonalKey) {
    await revoke.mutateAsync({ apiKeyId: id })
    await invalidateApiKeys(queryClient)
    toast.success("API key revoked")
  }

  const newKeyButton = canCreate && (
    <Button variant="secondary" prefix={<PlusIcon />} onClick={() => setEditor({})}>
      New API key…
    </Button>
  )

  return (
    <Page width="narrow" className="mx-auto">
      <Heading size="h4" as="h1">
        Account settings
      </Heading>
      <SectionHeader
        size="card"
        title="API keys"
        description="Give scripts access to specific workspaces. Edit a key to change its permissions."
        actions={!!keys.data?.length && newKeyButton}
      />
      <SettingsTable aria-label="Personal API keys" isPending={keys.isPending} skeletonRows={2}>
        {keys.isError && !keys.data && (
          <TableMessage
            kind="error"
            title="API keys did not load"
            description={getErrorMessage(keys.error)}
            onRetry={() => void keys.refetch()}
          />
        )}
        {keys.data?.length === 0 && (
          <TableMessage
            kind="empty"
            icon={<KeyIcon />}
            title="No API keys yet"
            description={
              canCreate
                ? "Create your first key to use the API."
                : "Only workspace admins can create keys."
            }
            action={newKeyButton}
          />
        )}
        {keys.data?.map(key => (
          <TableRow key={key.id} size="identity">
            <TableIdentityCell
              leading={<KeyIcon className="size-4 text-ink-muted" />}
              title={key.name}
              detail={
                <>
                  {formatCount(key.grants.length, "workspace")} · <ShortDate date={key.createdAt} />
                </>
              }
            />
            <TableCell>
              <Button variant="secondary" size="sm" onClick={() => setEditor({ existing: key })}>
                Edit
              </Button>
            </TableCell>
            <TableCell align="end">
              <Button
                variant="secondary"
                tone="danger"
                size="sm"
                onClick={() => setKeyToRevoke(key)}
              >
                Revoke
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </SettingsTable>
      {editor && <ApiKeyDialog existing={editor.existing} onClose={() => setEditor(null)} />}
      <ConfirmItemDialog
        item={keyToRevoke}
        title="Revoke API key"
        description={({ name }) =>
          `Scripts using ${name} lose access to every workspace immediately. You can't undo this.`
        }
        action="Revoke API key"
        onClose={() => setKeyToRevoke(null)}
        onConfirm={handleRevoke}
        onError={error => toast.error(getErrorMessage(error))}
      />
    </Page>
  )
}
