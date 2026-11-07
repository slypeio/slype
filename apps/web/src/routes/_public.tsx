import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import { AuthPage } from "~/components/auth-page"
import { sessionQuery } from "~/lib/auth"

export const Route = createFileRoute("/_public")({
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery)

    if (session) {
      throw redirect({ to: "/" })
    }
  },
  component: PublicLayout,
})

function PublicLayout() {
  return (
    <AuthPage>
      <Outlet />
    </AuthPage>
  )
}
