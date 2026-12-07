import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useRouter } from "@tanstack/react-router"
import { AuthCard } from "@underpin/ui/auth-card"
import { Callout, CalloutText } from "@underpin/ui/callout"
import { Form } from "@underpin/ui/form"
import { TextLink } from "@underpin/ui/text-link"
import { submit, useAppForm } from "~/components/form"
import { orpc } from "~/lib/api"
import { authClient } from "~/lib/auth"
import { authSearchSchema, signUpSchema } from "~/lib/auth-schemas"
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
        <Callout>
          <CalloutText>
            Ask a workspace admin for an invite link, then open it to create your account.
          </CalloutText>
        </Callout>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Create your account" footer={footer}>
      <Form form={form} className="flex flex-col gap-4">
        <form.FormError />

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

        <form.SubmitButton size="lg">Create account</form.SubmitButton>
      </Form>
    </AuthCard>
  )
}
