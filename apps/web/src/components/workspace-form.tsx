import { newWorkspaceSchema } from "@slype/core/workspace"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useAppForm } from "@underpin/ui/app-form"
import { Form } from "@underpin/ui/form"
import { slugify } from "@underpin/utils"
import { createContext, type ReactNode, use } from "react"
import { orpc } from "~/lib/api"
import { READER_ZONE } from "~/lib/dates"
import { isConflict } from "~/lib/errors"
import { setFieldError, submit } from "~/lib/forms"

// The form always holds a zone, so its values match the schema's input.
const workspaceFormSchema = newWorkspaceSchema.required({ timezone: true })

/**
 * Creating the workspace also makes it the active one on the server, so home opens on it. The zone
 * is the creator's own, and admins change it later in Settings > General.
 */
function useNewWorkspaceForm({ onCreated, stayOnPage }: WorkspaceFormProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const create = useMutation(orpc.workspaces.create.mutationOptions())

  return useAppForm({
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
        if (!stayOnPage) {
          await navigate({ to: "/" })
        }
      })
    },
  })
}

const WorkspaceFormContext = createContext<ReturnType<typeof useNewWorkspaceForm> | null>(null)

function useWorkspaceFormContext() {
  const form = use(WorkspaceFormContext)

  if (!form) {
    throw new Error("WorkspaceForm parts must sit inside a WorkspaceForm.")
  }

  return form
}

interface WorkspaceFormProps {
  className?: string
  /**
   * Lays out `WorkspaceFormFields` and `WorkspaceFormSubmit`, one way on a page, another in a
   * dialog.
   */
  children: ReactNode
  onCreated?: () => void
  stayOnPage?: boolean
}

/** A new workspace, which takes the creator's time zone. */
export function WorkspaceForm(props: WorkspaceFormProps) {
  const form = useNewWorkspaceForm(props)

  return (
    <WorkspaceFormContext value={form}>
      <Form form={form} className={props.className}>
        {props.children}
      </Form>
    </WorkspaceFormContext>
  )
}

/** The name and slug. The slug follows the name until the user edits it. */
export function WorkspaceFormFields() {
  const form = useWorkspaceFormContext()

  return (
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
}

export function WorkspaceFormSubmit() {
  const form = useWorkspaceFormContext()

  return <form.SubmitButton>Create workspace</form.SubmitButton>
}
