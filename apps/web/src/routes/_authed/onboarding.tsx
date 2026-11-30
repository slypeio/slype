import { createFileRoute, redirect } from "@tanstack/react-router"
import { AuthCard, AuthPage } from "@underpin/ui/auth-card"
import { TextLink } from "@underpin/ui/text-link"
import { AuthField } from "~/components/auth-field"
import { Logo } from "~/components/logo"
import { WorkspaceForm } from "~/components/workspace-form"
import { signOut } from "~/lib/auth"

export const Route = createFileRoute("/_authed/onboarding")({
  beforeLoad: ({ context }) => {
    if (context.hasWorkspace) {
      throw redirect({ to: "/" })
    }
  },
  component: OnboardingPage,
})

function OnboardingPage() {
  return (
    <AuthPage logo={<Logo />} background={<AuthField />}>
      <AuthCard
        title="Create your workspace"
        description="A workspace holds your domains, links and members."
        footer={
          <>
            Wrong account?{" "}
            <TextLink
              render={
                <button type="button" onClick={() => void signOut()}>
                  Sign out
                </button>
              }
            />
          </>
        }
      >
        <WorkspaceForm className="flex flex-col gap-4">
          {(fields, submitButton) => (
            <>
              {fields}
              {submitButton}
            </>
          )}
        </WorkspaceForm>
      </AuthCard>
    </AuthPage>
  )
}
