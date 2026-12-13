import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useAppForm } from "@underpin/ui/app-form"
import { Callout } from "@underpin/ui/callout"
import { Dialog, DialogContent, FormDialogBody } from "@underpin/ui/dialog"
import { Form } from "@underpin/ui/form"
import { useState } from "react"
import { z } from "zod"
import { DnsRecord } from "~/components/domains/dns-record"
import { orpc } from "~/lib/api"
import { invalidateDomainLists } from "~/lib/domain-queries"
import { findTakeoverRecord } from "~/lib/errors"
import { submit } from "~/lib/forms"
import { useActiveWorkspace } from "~/lib/workspaces"

const newDomainSchema = z.object({
  hostname: z.string().trim().min(1, "Enter a hostname, such as go.acme.com."),
})

interface NewDomainFormProps {
  onCreated: () => void
}

/** The form is a child of the popup, so every opening starts empty. */
function NewDomainForm({ onCreated }: NewDomainFormProps) {
  const workspace = useActiveWorkspace()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const create = useMutation(orpc.domains.create.mutationOptions())
  const [takeoverRecord, setTakeoverRecord] = useState<ReturnType<typeof findTakeoverRecord>>()

  const form = useAppForm({
    defaultValues: { hostname: "" },
    validators: { onDynamic: newDomainSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        const { hostname } = newDomainSchema.parse(value)

        try {
          const domain = await create.mutateAsync({ workspaceId: workspace.id, hostname })

          await invalidateDomainLists(queryClient, workspace.id)
          onCreated()
          await navigate({
            to: "/domains/$domainId",
            params: { domainId: domain.id },
          })
        } catch (error) {
          const record = findTakeoverRecord(error)

          if (!record) {
            setTakeoverRecord(undefined)
            throw error
          }

          setTakeoverRecord(record)
        }
      })
    },
  })

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title="New domain"
        description="Add the hostname first. Slype then shows the DNS record that proves it is yours."
        submit={<form.SubmitButton>Create domain</form.SubmitButton>}
      >
        <form.AppField name="hostname" listeners={{ onChange: () => setTakeoverRecord(undefined) }}>
          {field => (
            <field.TextField
              label="Hostname"
              isRequired
              placeholder="go.acme.com"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          )}
        </form.AppField>

        <form.FormError />

        {takeoverRecord && (
          <>
            <Callout
              tone="warning"
              live="polite"
              message="Another workspace claimed this hostname but never proved it. Publish this record, then create the domain again to take it over. That workspace loses the domain and its links."
            />

            <DnsRecord record={takeoverRecord} />
          </>
        )}
      </FormDialogBody>
    </Form>
  )
}

interface NewDomainDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function NewDomainDialog({ open, onOpenChange }: NewDomainDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <NewDomainForm onCreated={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
