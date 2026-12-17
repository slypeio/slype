import type { WorkspaceGrant } from "@slype/core/api-keys"
import { hasRole } from "@slype/core/members"
import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { AuthCard, AuthCardSkeleton, AuthPage } from "@underpin/ui/auth-card"
import { Button } from "@underpin/ui/button"
import { Callout } from "@underpin/ui/callout"
import { useState } from "react"
import { AuthField } from "~/components/auth-field"
import { Logo } from "~/components/logo"
import { WorkspaceAccessPicker } from "~/components/settings/workspace-access-picker"
import {
  WorkspaceForm,
  WorkspaceFormFields,
  WorkspaceFormSubmit,
} from "~/components/workspace-form"
import { orpc } from "~/lib/api"
import { sessionQuery, signOut } from "~/lib/auth"
import { getApiErrorMessage } from "~/lib/errors"
import { useWorkspaces } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/oauth/connect")({
  beforeLoad: () => ({ query: window.location.search.slice(1) }),
  component: ConnectPage,
})

function ConnectPage() {
  const { query } = Route.useRouteContext()
  return (
    <AuthPage logo={<Logo />} background={<AuthField />}>
      <Consent key={query} query={query} />
    </AuthPage>
  )
}

function Consent({ query }: { query: string }) {
  const { data: session } = useQuery(sessionQuery)
  const client = useQuery(orpc.oauth.client.queryOptions({ input: { query }, gcTime: 0 }))
  const decide = useMutation(
    orpc.oauth.decide.mutationOptions({
      gcTime: 0,
      onSuccess: ({ redirect }) => window.location.assign(redirect),
    }),
  )
  const workspaces = useWorkspaces()
  const eligible = new Set(
    workspaces.filter(({ role }) => hasRole(role, "admin")).map(({ id }) => id),
  )
  const [selected, setSelected] = useState<WorkspaceGrant[]>([])
  const grants = selected.filter(grant => eligible.has(grant.workspaceId))
  const busy = decide.isPending || decide.isSuccess

  if (client.isPending) {
    return <AuthCardSkeleton mark={false} />
  }

  if (client.isError) {
    return (
      <AuthCard title="Couldn’t connect the app">
        <Callout tone="danger" message={getApiErrorMessage(client.error)} />
        <Button variant="secondary" render={<Link to="/" />}>
          Go to the dashboard
        </Button>
      </AuthCard>
    )
  }

  const { name, redirectHost, requiresLogin } = client.data
  if (requiresLogin) {
    return (
      <AuthCard
        title="Sign in again"
        description="This app needs you to sign in again before you can share workspaces."
      >
        <Button onClick={() => signOut(`/oauth/connect?${query}`)}>Sign out and continue</Button>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => decide.mutate({ query, grants: null })}
        >
          Deny
        </Button>
      </AuthCard>
    )
  }

  return (
    <AuthCard
      title={
        <>
          Connect <bdi className="wrap-anywhere">{name}</bdi> to Slype?
        </>
      }
      description={
        <>
          Slype hasn’t verified the app’s name. Your browser will return to{" "}
          <strong className="wrap-anywhere text-ink">{redirectHost}</strong>. Only allow access if
          you trust this destination.
        </>
      }
      footer={
        <>
          Signed in as <span className="wrap-anywhere">{session?.user.email}</span>
        </>
      }
    >
      {eligible.size ? (
        <WorkspaceAccessPicker
          forApp
          disabled={busy}
          initial={[]}
          value={grants}
          onChange={setSelected}
        />
      ) : (
        <>
          <Callout message="You can only share workspaces you manage. Create a workspace to continue." />
          <WorkspaceForm stayOnPage className="flex flex-col gap-4">
            <WorkspaceFormFields />
            <WorkspaceFormSubmit />
          </WorkspaceForm>
        </>
      )}

      {decide.isError && (
        <Callout tone="danger" live="assertive" message={getApiErrorMessage(decide.error)} />
      )}

      <div className="flex gap-2">
        <Button
          className="flex-1"
          size="lg"
          variant="secondary"
          disabled={busy}
          isPending={decide.isPending && decide.variables.grants === null}
          onClick={() => decide.mutate({ query, grants: null })}
        >
          Deny
        </Button>
        {eligible.size > 0 && (
          <Button
            className="flex-1"
            size="lg"
            disabled={busy || !grants.length || grants.some(grant => !grant.scopes.length)}
            isPending={decide.isPending && decide.variables.grants !== null}
            onClick={() => decide.mutate({ query, grants })}
          >
            Allow access
          </Button>
        )}
      </div>
    </AuthCard>
  )
}
