import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useRouter } from "@tanstack/react-router"
import { useAppForm } from "@underpin/ui/app-form"
import { AuthForm } from "@underpin/ui/auth-form"
import { TextLink } from "@underpin/ui/text-link"
import { orpc } from "~/lib/api"
import { authClient } from "~/lib/auth"
import { authSearchSchema, signInSchema } from "~/lib/auth-schemas"
import { submit } from "~/lib/forms"
import { findInviteToken, getSafeRedirect } from "~/lib/safe-redirect"

export const Route = createFileRoute("/_public/sign-in")({
  validateSearch: authSearchSchema,
  component: SignInPage,
})

function SignInPage() {
  const { redirect } = Route.useSearch()
  const queryClient = useQueryClient()
  const router = useRouter()
  const instance = useQuery(orpc.instance.get.queryOptions())

  const form = useAppForm({
    defaultValues: { email: "", password: "" },
    validators: { onDynamic: signInSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        const { error } = await authClient.signIn.email(value)

        if (error) {
          throw new Error(error.message ?? "Couldn't sign you in.")
        }

        queryClient.clear()
        router.history.push(getSafeRedirect(redirect))
      })
    },
  })

  return (
    <AuthForm
      form={form}
      submitLabel="Sign in"
      title="Sign in to Slype"
      footer={
        // An invite-only instance offers sign-up only to someone who arrived from an invite link.
        (!instance.data?.inviteRequired || findInviteToken(redirect)) && (
          <>
            No account yet?{" "}
            <TextLink render={<Link to="/sign-up" search={{ redirect }} />}>Sign up</TextLink>
          </>
        )
      }
    >
      <form.AppField name="email">
        {field => <field.TextField label="Email" isRequired type="email" autoComplete="email" />}
      </form.AppField>

      <form.AppField name="password">
        {field => (
          <field.TextField
            label="Password"
            isRequired
            type="password"
            autoComplete="current-password"
          />
        )}
      </form.AppField>
    </AuthForm>
  )
}
