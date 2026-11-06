import { Form } from "@dirstack/ui/form"
import { TextLink } from "@dirstack/ui/text-link"
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useRouter } from "@tanstack/react-router"
import { AuthCard } from "~/web/components/auth-card"
import { submit, useAppForm } from "~/web/components/form"
import { authClient } from "~/web/lib/auth"
import { authSearchSchema, signUpSchema } from "~/web/lib/auth-schemas"
import { getSafeRedirect } from "~/web/lib/safe-redirect"

export const Route = createFileRoute("/_public/sign-up")({
  validateSearch: authSearchSchema,
  component: SignUpPage,
})

function SignUpPage() {
  const { redirect } = Route.useSearch()
  const queryClient = useQueryClient()
  const router = useRouter()

  const form = useAppForm({
    defaultValues: { name: "", email: "", password: "" },
    validators: { onDynamic: signUpSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        const { error } = await authClient.signUp.email(signUpSchema.parse(value))

        if (error) {
          throw new Error(error.message ?? "Couldn't create your account.")
        }

        queryClient.clear()
        router.history.push(getSafeRedirect(redirect))
      })
    },
  })

  return (
    <AuthCard
      title="Create your account"
      footer={
        <>
          Already have an account?{" "}
          <TextLink render={<Link to="/sign-in" search={{ redirect }} />}>Sign in</TextLink>
        </>
      }
    >
      <Form form={form} className="flex flex-col gap-4">
        <form.FormError />

        <form.AppField name="name">
          {field => <field.TextField label="Name" autoComplete="name" />}
        </form.AppField>

        <form.AppField name="email">
          {field => <field.TextField label="Email" type="email" autoComplete="email" />}
        </form.AppField>

        <form.AppField name="password">
          {field => (
            <field.TextField label="Password" type="password" autoComplete="new-password" />
          )}
        </form.AppField>

        <form.SubmitButton size="lg">Create account</form.SubmitButton>
      </Form>
    </AuthCard>
  )
}
