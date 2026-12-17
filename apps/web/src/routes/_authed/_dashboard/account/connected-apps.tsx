import { noop, useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Page } from "@underpin/ui/page"
import { SectionHeader } from "@underpin/ui/section-header"
import { keyBy } from "@underpin/utils"
import { ConnectedApps } from "~/components/settings/connected-apps"
import { orpc } from "~/lib/api"
import { personalAppsQuery } from "~/lib/connected-apps"
import { useWorkspaces } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/account/connected-apps")({
  loader: ({ context: { queryClient } }) => {
    void queryClient.query(personalAppsQuery).catch(noop)
  },
  component: ConnectedAppsPage,
})

function ConnectedAppsPage() {
  const apps = useQuery(personalAppsQuery)
  const workspaces = useWorkspaces()
  const labels = keyBy(workspaces, workspace => workspace.id)
  function workspaceLabel(id: string) {
    const workspace = labels[id]
    if (!workspace) {
      return id
    }
    return workspaces.some(other => other.name === workspace.name && other.id !== id)
      ? `${workspace.name} (${workspace.slug})`
      : workspace.name
  }
  const revoke = useMutation(orpc.oauth.revokePersonal.mutationOptions())
  const rows = apps.data?.flatMap(({ grants, ...app }) =>
    grants.map(grant => ({
      ...app,
      ...grant,
      workspaceName: workspaceLabel(grant.workspaceId),
    })),
  )

  return (
    <Page width="narrow">
      <SectionHeader
        title="Connected apps"
        description="Remove access to one workspace or disconnect an app from all your workspaces."
      />
      <ConnectedApps
        query={apps}
        rows={rows ?? []}
        onRemove={(id, workspaceId) => revoke.mutateAsync({ id, workspaceId })}
        onRevoke={id => revoke.mutateAsync({ id })}
      />
    </Page>
  )
}
