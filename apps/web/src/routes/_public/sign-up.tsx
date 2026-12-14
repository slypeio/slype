import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useRouter } from "@tanstack/react-router"
import { useAppForm } from "@underpin/ui/app-form"
import { AuthCard } from "@underpin/ui/auth-card"
import { AuthForm } from "@underpin/ui/auth-form"
import { Callout } from "@underpin/ui/callout"
import { TextLink } from "@underpin/ui/text-link"
import { orpc } from "~/lib/api"
import { authClient } from "~/lib/auth"
import { authSearchSchema, signUpSchema } from "~/lib/auth-schemas"
import { submit } from "~/lib/forms"
import { findInviteToken, getSafeRedirect } from "~/lib/safe-redirect"

export const Route = createFileRoute("/_public/sign-up")({
  validateSearch: authSearchSchema,
  component: SignUpPage,
})

function SignUpPage() {
  const { redirect } = Route.useSearch()
  const queryClient = useQueryClient()
  const router = useRouter()
  const instance = useQuery(orpc.instance.get.queryOptions())
  // An invite page sends a signed-out visitor here through sign-in, with itself as the redirect.
  const inviteToken = findInviteToken(redirect)

  const form = useAppForm({
    defaultValues: { name: "", email: "", password: "" },
    validators: { onDynamic: signUpSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        // A variable, not a literal: the client's type lists only its own fields, and the server's
        // sign-up hook reads `inviteToken`.
        const body = { ...signUpSchema.parse(value), inviteToken }
        const { error } = await authClient.signUp.email(body)

        if (error) {
          throw new Error(error.message ?? "Couldn't create your account.")
        }

        queryClient.clear()
        router.history.push(getSafeRedirect(redirect))
      })
    },
  })

  const footer = (
    <>
      Already have an account?{" "}
      <TextLink render={<Link to="/sign-in" search={{ redirect }} />}>Sign in</TextLink>
    </>
  )

  // The server refuses the sign-up anyway. This only saves filling in a form that would fail.
  if (instance.data?.inviteRequired && !inviteToken) {
    return (
      <AuthCard title="Sign-up is by invite only" footer={footer}>
        <Callout message="Ask a workspace admin for an invite link, then open it to create your account." />
      </AuthCard>
    )
  }

  return (
    <AuthForm form={form} submitLabel="Create account" title="Create your account" footer={footer}>
      <form.AppField name="name">
        {field => <field.TextField label="Name" isRequired autoComplete="name" />}
      </form.AppField>

      <form.AppField name="email">
        {field => <field.TextField label="Email" isRequired type="email" autoComplete="email" />}
      </form.AppField>

      <form.AppField name="password">
        {field => (
          <field.TextField
            label="Password"
            isRequired
            type="password"
            autoComplete="new-password"
          />
        )}
      </form.AppField>
    </AuthForm>
  )
}
