import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useLocation, useNavigate } from "@tanstack/react-router"
import { AuthCard, AuthCardSkeleton, AuthPage } from "@underpin/ui/auth-card"
import { Button } from "@underpin/ui/button"
import { Callout, CalloutText } from "@underpin/ui/callout"
import { TextLink } from "@underpin/ui/text-link"
import { AuthField } from "~/components/auth-field"
import { Logo } from "~/components/logo"
import { orpc } from "~/lib/api"
import { sessionQuery, signOut } from "~/lib/auth"
import { getApiErrorMessage } from "~/lib/errors"
import { getRoleWithArticle } from "~/lib/members"

export const Route = createFileRoute("/_authed/invite/$token")({
  component: InvitePage,
})

function InvitePage() {
  const { token } = Route.useParams()
  const { pathname } = useLocation()
  const { data: session } = useQuery(sessionQuery)
  const invite = useQuery(orpc.members.getInvite.queryOptions({ input: { token } }))
  const accept = useMutation(orpc.members.acceptInvite.mutationOptions())
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  function handleAccept() {
    accept.mutate(
      { token },
      {
        onSuccess: async () => {
          // The route guards read the workspace list, which has no observer on this page.
          await queryClient.invalidateQueries({ refetchType: "all" })
          await navigate({ to: "/" })
        },
      },
    )
  }

  const accountFooter = (
    <>
      Signed in as {session?.user.email}. Wrong account?{" "}
      <TextLink
        render={
          <button type="button" onClick={() => void signOut(pathname)}>
            Sign out
          </button>
        }
      />
    </>
  )

  return (
    <AuthPage logo={<Logo />} background={<AuthField />}>
      {invite.isPending && <AuthCardSkeleton mark={false} />}

      {invite.isError && (
        <AuthCard title="This invite can't be used" footer={accountFooter}>
          <Callout tone="danger">
            <CalloutText>{getApiErrorMessage(invite.error)}</CalloutText>
          </Callout>

          <Button variant="secondary" size="lg" render={<Link to="/" />}>
            Go to the dashboard
          </Button>
        </AuthCard>
      )}

      {invite.isSuccess && (
        <AuthCard
          title={
            invite.data.isMember
              ? `You're already in ${invite.data.workspaceName}`
              : `Join ${invite.data.workspaceName}`
          }
          description={
            invite.data.isMember
              ? "This link adds nothing to your account, and your role stays the same."
              : `${invite.data.inviterName} invited you as ${getRoleWithArticle(invite.data.role)}.`
          }
          footer={accountFooter}
        >
          {accept.isError && (
            <Callout tone="danger" live="assertive">
              <CalloutText>{getApiErrorMessage(accept.error)}</CalloutText>
            </Callout>
          )}

          <Button size="lg" isPending={accept.isPending} onClick={handleAccept}>
            {invite.data.isMember ? "Open workspace" : "Join workspace"}
          </Button>
        </AuthCard>
      )}
    </AuthPage>
  )
}
