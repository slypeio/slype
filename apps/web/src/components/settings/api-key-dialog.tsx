import { apiKeySchema, workspaceGrantSchema } from "@slype/core/api-keys"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useAppForm } from "@underpin/ui/app-form"
import { Callout } from "@underpin/ui/callout"
import { CopySecret } from "@underpin/ui/copy-secret"
import { Dialog, DialogContent, FormDialogBody } from "@underpin/ui/dialog"
import { fieldError, Form } from "@underpin/ui/form"
import { useState } from "react"
import { toast } from "sonner"
import { WorkspaceAccessPicker } from "~/components/settings/workspace-access-picker"
import { orpc } from "~/lib/api"
import { invalidateApiKeys, type PersonalKey } from "~/lib/api-key-queries"
import { submit } from "~/lib/forms"

interface ApiKeyFormProps {
  existing?: PersonalKey
  revealedKey?: string
  onCreated: (key: string) => void
  onSaved: () => void
}

function ApiKeyForm({ existing, revealedKey, onCreated, onSaved }: ApiKeyFormProps) {
  const queryClient = useQueryClient()
  const create = useMutation(orpc.apiKeys.create.mutationOptions({ gcTime: 0 }))
  const update = useMutation(orpc.apiKeys.update.mutationOptions())
  const initial = existing?.grants.map(grant => workspaceGrantSchema.parse(grant)) ?? []

  const form = useAppForm({
    defaultValues: { name: existing?.name ?? "", grants: initial },
    validators: { onDynamic: apiKeySchema },
    onSubmit: ({ value, formApi }) =>
      submit(formApi, async () => {
        const input = apiKeySchema.parse(value)
        if (existing) {
          await update.mutateAsync({ ...input, apiKeyId: existing.id, version: existing.version })
          onSaved()
          toast.success("API key updated")
        } else {
          const created = await create.mutateAsync(input)
          onCreated(created.key)
        }
        await invalidateApiKeys(queryClient)
      }),
  })

  if (revealedKey) {
    return (
      <CopySecret
        replacing
        title="Copy your API key"
        description="Use it in the Authorization header as a Bearer token."
        label="API key"
        value={revealedKey}
      >
        <Callout
          tone="warning"
          message="Copy this key now. Slype stores only a hash of it, so nobody can show it to you again."
        />
      </CopySecret>
    )
  }

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title={existing ? "Edit API key" : "New API key"}
        description="Choose the workspaces this key can access. New workspaces stay private until you add them."
        submit={
          <form.SubmitButton>{existing ? "Save changes" : "Create API key"}</form.SubmitButton>
        }
      >
        <form.AppField name="name">
          {field => (
            <field.TextField label="Name" isRequired maxLength={100} placeholder="Deploy script" />
          )}
        </form.AppField>

        <form.AppField name="grants">
          {field => (
            <WorkspaceAccessPicker
              initial={initial}
              value={field.state.value}
              onChange={field.handleChange}
              error={fieldError(field.state.meta)}
            />
          )}
        </form.AppField>

        <form.FormError />
      </FormDialogBody>
    </Form>
  )
}

interface ApiKeyDialogProps {
  existing?: PersonalKey
  onClose: () => void
}

export function ApiKeyDialog({ existing, onClose }: ApiKeyDialogProps) {
  const [revealedKey, setRevealedKey] = useState<string>()

  return (
    <Dialog
      open
      disablePointerDismissal={!!revealedKey}
      onOpenChange={(isOpen, details) => {
        // The key can never be shown again, so only a press on a close control ends this step.
        if (!isOpen && revealedKey && details.reason !== "close-press") {
          details.cancel()
          return
        }

        if (!isOpen) {
          onClose()
        }
      }}
    >
      <DialogContent hideClose={!!revealedKey}>
        <ApiKeyForm
          existing={existing}
          onSaved={onClose}
          revealedKey={revealedKey}
          onCreated={setRevealedKey}
        />
      </DialogContent>
    </Dialog>
  )
}
