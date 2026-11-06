import { Button } from "@dirstack/ui/button"
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTrigger,
} from "@dirstack/ui/dialog"
import { Form } from "@dirstack/ui/form"
import { formatNumber } from "@dirstack/utils"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { z } from "zod"
import { submit, useAppForm } from "~/web/components/form"
import { orpc } from "~/web/lib/api"
import { getApiKeysQuery } from "~/web/lib/api-key-queries"
import { getDomainsQuery } from "~/web/lib/domain-queries"
import { isHostnameConfirmed } from "~/web/lib/domains"
import { useActiveWorkspace } from "~/web/lib/workspaces"

interface DomainToDelete {
  id: string
  hostname: string
  linkCount: number
}

interface DeleteDomainFormProps {
  domain: DomainToDelete
}

function getLinkCountLabel(linkCount: number) {
  return linkCount === 1 ? "its 1 link" : `its ${formatNumber(linkCount)} links`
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
          description={`This deletes ${domain.hostname}, ${getLinkCountLabel(domain.linkCount)}, all of its clicks and any API keys limited to it. You can't undo this.`}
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

interface DeleteDomainButtonProps {
  domain: DomainToDelete
}

/** The trigger and its dialog, which asks for the hostname because the delete takes the links. */
export function DeleteDomainButton({ domain }: DeleteDomainButtonProps) {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="secondary" tone="danger" />}>
        Delete domain
      </DialogTrigger>

      <DialogContent>
        <DeleteDomainForm domain={domain} />
      </DialogContent>
    </Dialog>
  )
}
