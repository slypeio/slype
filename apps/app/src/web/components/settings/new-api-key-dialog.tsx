import { Button } from "@dirstack/ui/button"
import { Callout, CalloutText } from "@dirstack/ui/callout"
import { Checkbox } from "@dirstack/ui/checkbox"
import { CopyInput } from "@dirstack/ui/copy-input"
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from "@dirstack/ui/dialog"
import { fieldError, Form } from "@dirstack/ui/form"
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { API_KEY_SCOPES, type ApiKeyScope } from "@wend/core/api-keys"
import { useId, useState } from "react"
import { z } from "zod"
import { submit, useAppForm } from "~/web/components/form"
import { orpc } from "~/web/lib/api"
import { getApiKeysQuery } from "~/web/lib/api-key-queries"
import { getDomainsQuery } from "~/web/lib/domain-queries"
import { useActiveWorkspace } from "~/web/lib/workspaces"

const ALL_DOMAINS = "all"

const SCOPE_LABELS: Record<ApiKeyScope, string> = {
  "links:read": "Read links",
  "links:write": "Create and edit links",
  "tags:read": "Read tags",
  "tags:write": "Create and edit tags",
}

const apiKeySchema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(100, "Use at most 100 characters."),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1, "Choose at least one permission."),
  domainId: z.string(),
})

interface NewApiKeyFlowProps {
  revealedKey: string | undefined
  onCreated: (key: string) => void
}

/** The form, then the key itself. The form is a child of the popup, so each opening resets it. */
function NewApiKeyFlow({ revealedKey, onCreated }: NewApiKeyFlowProps) {
  const workspace = useActiveWorkspace()
  const queryClient = useQueryClient()
  const { data: domains } = useSuspenseQuery(getDomainsQuery(workspace.id))
  // No cache time, so the plain key leaves memory with this dialog.
  const create = useMutation(orpc.apiKeys.create.mutationOptions({ gcTime: 0 }))
  const scopesErrorId = useId()

  const form = useAppForm({
    defaultValues: {
      name: "",
      scopes: ["links:read", "links:write"] as ApiKeyScope[],
      domainId: ALL_DOMAINS,
    },
    validators: { onDynamic: apiKeySchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        const { name, scopes, domainId } = apiKeySchema.parse(value)
        const created = await create.mutateAsync({
          workspaceId: workspace.id,
          name,
          scopes,
          domainId: domainId === ALL_DOMAINS ? undefined : domainId,
        })

        // The key shows first, because it can never be read again if anything after this fails.
        onCreated(created.key)
        await queryClient.invalidateQueries({ queryKey: getApiKeysQuery(workspace.id).queryKey })
      })
    },
  })

  if (revealedKey) {
    return (
      <>
        <DialogBody>
          <DialogHeader
            title="Copy your API key"
            description="Use it in the Authorization header as a Bearer token."
          />

          <CopyInput aria-label="API key" value={revealedKey} className="font-mono" />

          <Callout tone="warning">
            <CalloutText>
              Copy this key now. Wend stores only a hash of it, so nobody can show it to you again.
            </CalloutText>
          </Callout>
        </DialogBody>

        <DialogFooter>
          <DialogClose render={<Button />}>Done</DialogClose>
        </DialogFooter>
      </>
    )
  }

  return (
    <Form form={form} className="contents">
      <DialogBody>
        <DialogHeader
          title="New API key"
          description="A key works until someone revokes it, or until the person who created it leaves."
        />

        <form.AppField name="name">
          {field => <field.TextField label="Name" maxLength={100} placeholder="Deploy script" />}
        </form.AppField>

        <form.AppField name="scopes">
          {field => {
            const message = fieldError(field.state.meta)

            return (
              <fieldset className="flex flex-col" aria-describedby={message && scopesErrorId}>
                <legend className="mb-1.5 font-medium text-sm">Permissions</legend>

                {API_KEY_SCOPES.map(scope => (
                  <label
                    key={scope}
                    className="flex min-h-8 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11"
                  >
                    <Checkbox
                      checked={field.state.value.includes(scope)}
                      onCheckedChange={checked => {
                        const others = field.state.value.filter(value => value !== scope)

                        field.handleChange(checked ? [...others, scope] : others)
                      }}
                    />
                    {SCOPE_LABELS[scope]}
                  </label>
                ))}

                {message && (
                  <p id={scopesErrorId} className="text-danger-ink text-xs">
                    {message}
                  </p>
                )}
              </fieldset>
            )
          }}
        </form.AppField>

        {domains.length > 0 && (
          <form.AppField name="domainId">
            {field => (
              <field.SelectField
                label="Domains"
                items={{
                  [ALL_DOMAINS]: "All domains",
                  ...Object.fromEntries(domains.map(({ id, hostname }) => [id, hostname])),
                }}
              />
            )}
          </form.AppField>
        )}

        <form.FormError />
      </DialogBody>

      <DialogFooter>
        <DialogClose>Cancel</DialogClose>
        <form.SubmitButton>Create API key</form.SubmitButton>
      </DialogFooter>
    </Form>
  )
}

interface NewApiKeyDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function NewApiKeyDialog({ open, onOpenChange }: NewApiKeyDialogProps) {
  const [revealedKey, setRevealedKey] = useState<string>()

  return (
    <Dialog
      open={open}
      disablePointerDismissal={!!revealedKey}
      onOpenChange={(isOpen, details) => {
        // The key can never be shown again, so only a press on a close control ends this step.
        if (!isOpen && revealedKey && details.reason !== "close-press") {
          details.cancel()
          return
        }

        onOpenChange(isOpen)
      }}
      onOpenChangeComplete={isOpen => !isOpen && setRevealedKey(undefined)}
    >
      <DialogContent hideClose={!!revealedKey}>
        <NewApiKeyFlow revealedKey={revealedKey} onCreated={setRevealedKey} />
      </DialogContent>
    </Dialog>
  )
}
