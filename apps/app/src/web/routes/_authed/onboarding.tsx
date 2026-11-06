import { createFileRoute, redirect } from "@tanstack/react-router"
import { AuthCard } from "~/web/components/auth-card"
import { AuthPage } from "~/web/components/auth-page"
import { WorkspaceForm } from "~/web/components/workspace-form"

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
