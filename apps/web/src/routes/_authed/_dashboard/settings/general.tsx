import { hasRole } from "@slype/core/members"
import { workspaceUpdateSchema } from "@slype/core/workspace"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { Card } from "@underpin/ui/card"
import { DangerRow } from "@underpin/ui/danger-row"
import { DangerZoneCard } from "@underpin/ui/danger-zone-card"
import { Form } from "@underpin/ui/form"
import { FormSection } from "@underpin/ui/form-section"
import { getErrorMessage } from "@underpin/utils"
import { toast } from "sonner"
import { setFieldError, submit, useAppForm } from "~/components/form"
import { orpc } from "~/lib/api"
import { isConflict } from "~/lib/errors"
import { useActiveWorkspace, workspacesQuery } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings/general")({
  component: GeneralPage,
})

const workspaceDetailsSchema = workspaceUpdateSchema.required()

function WorkspaceDetailsCard() {
  const workspace = useActiveWorkspace()
  const queryClient = useQueryClient()
  const update = useMutation(orpc.workspaces.update.mutationOptions())
  const canManage = hasRole(workspace.role, "admin")
  const disabledReason = canManage ? undefined : "Only admins can change the workspace."

  const form = useAppForm({
    defaultValues: { name: workspace.name, slug: workspace.slug },
    validators: { onDynamic: workspaceDetailsSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        try {
          await update.mutateAsync({
            workspaceId: workspace.id,
            ...workspaceDetailsSchema.parse(value),
          })
        } catch (error) {
          if (!isConflict(error)) {
            throw error
          }

          setFieldError(formApi, "slug", "That slug is taken.")
          return
        }

        await queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey })
        toast.success("Workspace saved")
      })
    },
  })

  return (
    <Card>
      <FormSection
        render={<Form form={form} />}
        title="Workspace"
        description="How this workspace appears to its members."
        footer={canManage && <form.SubmitButton>Save workspace</form.SubmitButton>}
      >
        <form.AppField name="name">
          {field => (
            <field.TextField
              layout="rows"
              label="Name"
              description="Shown in the workspace menu."
              maxLength={100}
              placeholder="Acme"
              disabledReason={disabledReason}
            />
          )}
        </form.AppField>

        <form.AppField name="slug">
          {field => (
            <field.TextField
              layout="rows"
              label="Slug"
              description="Lowercase letters, numbers and single hyphens. Unique across Slype."
              maxLength={48}
              placeholder="acme"
              disabledReason={disabledReason}
            />
          )}
        </form.AppField>

        <form.FormError className="my-4" />
      </FormSection>
    </Card>
  )
}

/** Asks for the slug, because the delete takes every link and click with it. */
function DeleteWorkspaceCard() {
  const workspace = useActiveWorkspace()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const remove = useMutation(orpc.workspaces.delete.mutationOptions())

  async function deleteWorkspace() {
    await remove.mutateAsync({ workspaceId: workspace.id })

    // The route guards read the workspace list, which may have no observer by now.
    await queryClient.invalidateQueries({ refetchType: "all" })
    toast.success("Workspace deleted")
    await navigate({ to: "/" })
  }

  return (
    <DangerZoneCard>
      <DangerRow
        label="Delete workspace"
        description="Deletes the workspace with its domains, links, tags, API keys and clicks."
        trigger="Delete workspace…"
        title={`Delete ${workspace.name}?`}
        confirmDescription={`This deletes ${workspace.name} with its custom domains, links, tags, API keys and every click. Its members lose access at once.`}
        action="Delete workspace"
        confirm={{ text: workspace.slug }}
        onConfirm={deleteWorkspace}
        onError={error => toast.error(getErrorMessage(error))}
      />
    </DangerZoneCard>
  )
}

function GeneralPage() {
  const workspace = useActiveWorkspace()

  return (
    <>
      {/* The key refills the form when a save or another tab changes the workspace. */}
      <WorkspaceDetailsCard key={`${workspace.name}|${workspace.slug}`} />

      {hasRole(workspace.role, "owner") && <DeleteWorkspaceCard />}
    </>
  )
}
