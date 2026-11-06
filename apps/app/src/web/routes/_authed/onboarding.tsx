import { TextLink } from "@dirstack/ui/text-link"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { AuthCard } from "~/web/components/auth-card"
import { AuthPage } from "~/web/components/auth-page"
import { WorkspaceForm } from "~/web/components/workspace-form"
import { signOut } from "~/web/lib/auth"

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
    <AuthPage>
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
