import { Callout, CalloutText } from "@dirstack/ui/callout"
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from "@dirstack/ui/dialog"
import { Form } from "@dirstack/ui/form"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { z } from "zod"
import { submit, useAppForm } from "~/web/components/form"
import { DnsRecord } from "~/web/components/settings/dns-record"
import { orpc } from "~/web/lib/api"
import { getDomainsQuery } from "~/web/lib/domain-queries"
import { findTakeoverRecord } from "~/web/lib/errors"
import { useActiveWorkspace } from "~/web/lib/workspaces"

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

          await queryClient.invalidateQueries({ queryKey: getDomainsQuery(workspace.id).queryKey })
          onCreated()
          await navigate({
            to: "/settings/domains/$domainId",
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
      <DialogBody>
        <DialogHeader
          title="New domain"
          description="Add the hostname first. Wend then shows the DNS record that proves it is yours."
        />

        <form.AppField name="hostname" listeners={{ onChange: () => setTakeoverRecord(undefined) }}>
          {field => (
            <field.TextField
              label="Hostname"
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
            <Callout tone="warning" live="polite">
              <CalloutText>
                Another workspace claimed this hostname but never proved it. Publish this record,
                then create the domain again to take it over. That workspace loses the domain and
                its links.
              </CalloutText>
            </Callout>

            <DnsRecord record={takeoverRecord} />
          </>
        )}
      </DialogBody>

      <DialogFooter>
        <DialogClose>Cancel</DialogClose>
        <form.SubmitButton>Create domain</form.SubmitButton>
      </DialogFooter>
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
