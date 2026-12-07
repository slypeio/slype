import { newWorkspaceSchema } from "@slype/core/workspace"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Form } from "@underpin/ui/form"
import { slugify } from "@underpin/utils"
import type { ReactNode } from "react"
import { setFieldError, submit, useAppForm } from "~/components/form"
import { orpc } from "~/lib/api"
import { READER_ZONE } from "~/lib/dates"
import { isConflict } from "~/lib/errors"

// The form always holds a zone, so its values match the schema's input.
const workspaceFormSchema = newWorkspaceSchema.required({ timezone: true })

interface WorkspaceFormProps {
  className?: string
  /** Lays out the fields and the submit button, which differ between a page and a dialog. */
  children: (fields: ReactNode, submitButton: ReactNode) => ReactNode
  onCreated?: () => void
}

/**
 * The name and slug of a new workspace, which takes the creator's time zone. The slug follows the
 * name until the user edits it. Creating the workspace also makes it the active one on the server,
 * so home opens on it.
 */
export function WorkspaceForm({ className, children, onCreated }: WorkspaceFormProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const create = useMutation(orpc.workspaces.create.mutationOptions())

  const form = useAppForm({
    // The zone is the creator's own. Admins change it later in Settings > General.
    defaultValues: { name: "", slug: "", timezone: READER_ZONE },
    validators: { onDynamic: workspaceFormSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        try {
          await create.mutateAsync(workspaceFormSchema.parse(value))
        } catch (error) {
          if (!isConflict(error)) {
            throw error
          }

          setFieldError(formApi, "slug", "That slug is taken.")
          return
        }

        // Onboarding has no observer on the workspace list, so a plain invalidation would leave the
        // empty answer cached and send the user straight back.
        await queryClient.invalidateQueries({ refetchType: "all" })
        onCreated?.()
        await navigate({ to: "/" })
      })
    },
  })

  const fields = (
    <>
      <form.AppField
        name="name"
        listeners={{
          onChange: ({ value }) => {
            if (!form.getFieldMeta("slug")?.isDirty) {
              // Cutting at the limit can leave a trailing hyphen, which the slug rule rejects.
              const slug = slugify(value).slice(0, 48).replace(/-+$/, "")

              form.setFieldValue("slug", slug, { dontUpdateMeta: true })
            }
          },
        }}
      >
        {field => <field.TextField label="Name" isRequired maxLength={100} placeholder="Acme" />}
      </form.AppField>

      <form.AppField name="slug">
        {field => <field.TextField label="Slug" isRequired maxLength={48} placeholder="acme" />}
      </form.AppField>

      <form.FormError />
    </>
  )

  return (
    <Form form={form} className={className}>
      {children(fields, <form.SubmitButton>Create workspace</form.SubmitButton>)}
    </Form>
  )
}
