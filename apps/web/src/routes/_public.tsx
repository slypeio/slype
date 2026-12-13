import { createFileRoute, Outlet, redirect } from "@tanstack/react-router"
import { AuthPage } from "@underpin/ui/auth-card"
import { AuthField } from "~/components/auth-field"
import { Logo } from "~/components/logo"
import { sessionQuery } from "~/lib/auth"

export const Route = createFileRoute("/_public")({
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.query({ ...sessionQuery, staleTime: "static" })

    if (session) {
      throw redirect({ to: "/" })
    }
  },
  component: PublicLayout,
})

function PublicLayout() {
  return (
    <AuthPage logo={<Logo />} background={<AuthField />}>
      <Outlet />
    </AuthPage>
  )
}
