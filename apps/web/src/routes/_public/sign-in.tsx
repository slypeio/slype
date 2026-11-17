import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useRouter } from "@tanstack/react-router"
import { Form } from "@underpin/ui/form"
import { TextLink } from "@underpin/ui/text-link"
import { AuthCard } from "~/components/auth-card"
import { submit, useAppForm } from "~/components/form"
import { authClient } from "~/lib/auth"
import { authSearchSchema, signInSchema } from "~/lib/auth-schemas"
import { getSafeRedirect } from "~/lib/safe-redirect"

export const Route = createFileRoute("/_public/sign-in")({
  validateSearch: authSearchSchema,
  component: SignInPage,
})

function SignInPage() {
  const { redirect } = Route.useSearch()
  const queryClient = useQueryClient()
  const router = useRouter()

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
    <AuthCard
      title="Sign in"
      footer={
        <>
          No account yet?{" "}
          <TextLink render={<Link to="/sign-up" search={{ redirect }} />}>Sign up</TextLink>
        </>
      }
    >
      <Form form={form} className="flex flex-col gap-4">
        <form.FormError />

        <form.AppField name="email">
          {field => <field.TextField label="Email" type="email" autoComplete="email" />}
        </form.AppField>

        <form.AppField name="password">
          {field => (
            <field.TextField label="Password" type="password" autoComplete="current-password" />
          )}
        </form.AppField>

        <form.SubmitButton size="lg">Sign in</form.SubmitButton>
      </Form>
    </AuthCard>
  )
}
