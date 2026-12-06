import { hasRole } from "@slype/core/members"
import { workspaceUpdateSchema } from "@slype/core/workspace"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { Card } from "@underpin/ui/card"
import { DangerRow } from "@underpin/ui/danger-row"
import { DangerZoneCard } from "@underpin/ui/danger-zone-card"
import { EntityAvatar } from "@underpin/ui/entity-avatar"
import { Form } from "@underpin/ui/form"
import { FormSection } from "@underpin/ui/form-section"
import { getErrorMessage } from "@underpin/utils"
import { type ChangeEvent, useRef } from "react"
import { toast } from "sonner"
import { setFieldError, submit, useAppForm } from "~/components/form"
import { orpc } from "~/lib/api"
import { isConflict } from "~/lib/errors"
import { getTimeZoneItems } from "~/lib/time-zones"
import { findWorkspaceIconUrl, getScaledWorkspaceIcon } from "~/lib/workspace-icons"
import { useActiveWorkspace, workspacesQuery } from "~/lib/workspaces"

export const Route = createFileRoute("/_authed/_dashboard/settings/general")({
  component: GeneralPage,
})

const workspaceDetailsSchema = workspaceUpdateSchema.pick({ name: true, slug: true }).required()
const timeZoneSettingsSchema = workspaceUpdateSchema.pick({ timezone: true }).required()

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

/** Admins pick the zone whose midnight starts each day in the workspace's stats. */
function TimeZoneCard() {
  const workspace = useActiveWorkspace()
  const queryClient = useQueryClient()
  const update = useMutation(orpc.workspaces.update.mutationOptions())
  const canManage = hasRole(workspace.role, "admin")

  const form = useAppForm({
    defaultValues: { timezone: workspace.timezone },
    validators: { onDynamic: timeZoneSettingsSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        await update.mutateAsync({
          workspaceId: workspace.id,
          ...timeZoneSettingsSchema.parse(value),
        })

        // Charts and sparklines group clicks by day, so every cached one is out of date.
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey }),
          queryClient.invalidateQueries({ queryKey: orpc.stats.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.links.key() }),
        ])
        toast.success("Time zone saved")
      })
    },
  })

  return (
    <Card>
      <FormSection
        render={<Form form={form} />}
        title="Time zone"
        description="Each day in the stats starts at midnight in this zone, for every member."
        footer={canManage && <form.SubmitButton>Save time zone</form.SubmitButton>}
      >
        <form.AppField name="timezone">
          {field => (
            <field.SelectField
              layout="rows"
              label="Time zone"
              items={getTimeZoneItems(workspace.timezone)}
              disabledReason={canManage ? undefined : "Only admins can change the time zone."}
            />
          )}
        </form.AppField>

        <form.FormError className="my-4" />
      </FormSection>
    </Card>
  )
}

/** Admins upload or remove the icon. The browser scales it before it leaves the page. */
function WorkspaceIconCard() {
  const workspace = useActiveWorkspace()
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const setIcon = useMutation(orpc.workspaces.setIcon.mutationOptions())
  const removeIcon = useMutation(orpc.workspaces.removeIcon.mutationOptions())
  const canManage = hasRole(workspace.role, "admin")
  const iconUrl = findWorkspaceIconUrl(workspace)

  async function refresh(message: string) {
    await queryClient.invalidateQueries({ queryKey: workspacesQuery.queryKey })
    toast.success(message)
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Clearing the input lets the same file be picked again after a failure.
    event.target.value = ""

    if (!file) {
      return
    }

    try {
      const icon = await getScaledWorkspaceIcon(file)
      await setIcon.mutateAsync({ workspaceId: workspace.id, icon })
      await refresh("Icon saved")
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  async function handleRemove() {
    try {
      await removeIcon.mutateAsync({ workspaceId: workspace.id })
      await refresh("Icon removed")
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  return (
    <Card>
      <FormSection
        title="Icon"
        description="Shown beside the name in the workspace menu. A square image works best."
      >
        <div className="flex items-center gap-4 py-4">
          <EntityAvatar size="lg" name={workspace.name} src={iconUrl} />

          {canManage && (
            <div className="flex flex-wrap gap-2">
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleFile}
              />

              <Button
                variant="secondary"
                isPending={setIcon.isPending}
                onClick={() => inputRef.current?.click()}
              >
                {iconUrl ? "Replace icon…" : "Upload icon…"}
              </Button>

              {iconUrl && (
                <Button variant="ghost" isPending={removeIcon.isPending} onClick={handleRemove}>
                  Remove
                </Button>
              )}
            </div>
          )}
        </div>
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

      <WorkspaceIconCard />

      <TimeZoneCard key={workspace.timezone} />

      {hasRole(workspace.role, "owner") && <DeleteWorkspaceCard />}
    </>
  )
}
