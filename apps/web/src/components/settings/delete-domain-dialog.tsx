import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from "@underpin/ui/dialog"
import { Form } from "@underpin/ui/form"
import { toast } from "sonner"
import { z } from "zod"
import { submit, useAppForm } from "~/components/form"
import { orpc } from "~/lib/api"
import { getApiKeysQuery } from "~/lib/api-key-queries"
import { getDomainsQuery } from "~/lib/domain-queries"
import { isHostnameConfirmed } from "~/lib/domains"
import { formatLinkCount } from "~/lib/links"
import { useActiveWorkspace } from "~/lib/workspaces"

interface DomainToDelete {
  id: string
  hostname: string
  linkCount: number
}

interface DeleteDomainFormProps {
  domain: DomainToDelete
}

/** The form is a child of the popup, so every opening starts empty. */
function DeleteDomainForm({ domain }: DeleteDomainFormProps) {
  const workspace = useActiveWorkspace()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const remove = useMutation(orpc.domains.delete.mutationOptions())

  const confirmSchema = z.object({
    confirmHostname: z
      .string()
      .refine(
        value => isHostnameConfirmed(value, domain.hostname),
        `Type ${domain.hostname} to confirm.`,
      ),
  })

  const form = useAppForm({
    defaultValues: { confirmHostname: "" },
    validators: { onDynamic: confirmSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        await remove.mutateAsync({
          workspaceId: workspace.id,
          domainId: domain.id,
          confirmHostname: value.confirmHostname,
        })

        // The delete also removes the API keys limited to this domain.
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getDomainsQuery(workspace.id).queryKey }),
          queryClient.invalidateQueries({ queryKey: getApiKeysQuery(workspace.id).queryKey }),
        ])
        toast.success("Domain deleted")
        await navigate({ to: "/settings/domains" })
      })
    },
  })

  return (
    <Form form={form} className="contents">
      <DialogBody>
        <DialogHeader
          title="Delete domain"
          description={`This deletes ${domain.hostname}, its ${formatLinkCount(domain.linkCount)}, all of its clicks and any API keys limited to it. You can't undo this.`}
        />

        <form.AppField name="confirmHostname">
          {field => (
            <field.TextField
              label={`Type ${domain.hostname} to confirm`}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
            />
          )}
        </form.AppField>

        <form.FormError />
      </DialogBody>

      <DialogFooter>
        <DialogClose>Cancel</DialogClose>
        <form.SubmitButton tone="danger">Delete domain</form.SubmitButton>
      </DialogFooter>
    </Form>
  )
}

interface DeleteDomainDialogProps {
  domain: DomainToDelete
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Asks for the hostname, because the delete takes the domain's links with it. */
export function DeleteDomainDialog({ domain, open, onOpenChange }: DeleteDomainDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DeleteDomainForm domain={domain} />
      </DialogContent>
    </Dialog>
  )
}
