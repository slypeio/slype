import { Button } from "@dirstack/ui/button"
import { Callout, CalloutText } from "@dirstack/ui/callout"
import { CopyInput } from "@dirstack/ui/copy-input"
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from "@dirstack/ui/dialog"
import { Form } from "@dirstack/ui/form"
import { useMutation } from "@tanstack/react-query"
import { getGrantableRoles, MEMBER_ROLES, type MemberRole } from "@wend/core/members"
import { useState } from "react"
import { z } from "zod"
import { submit, useAppForm } from "~/web/components/form"
import { orpc } from "~/web/lib/api"
import { getInviteUrl, getRoleWithArticle, ROLE_DESCRIPTIONS, ROLE_LABELS } from "~/web/lib/members"
import { useActiveWorkspace } from "~/web/lib/workspaces"

const inviteSchema = z.object({ role: z.enum(MEMBER_ROLES) })

interface CreatedInvite {
  url: string
  role: MemberRole
}

/** The role step, then the link to copy. Both are children of the popup, so each opening resets. */
function InviteFlow() {
  const workspace = useActiveWorkspace()
  const create = useMutation(orpc.members.createInvite.mutationOptions())
  const [invite, setInvite] = useState<CreatedInvite>()

  const form = useAppForm({
    defaultValues: { role: "member" as string },
    validators: { onDynamic: inviteSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        const { role } = inviteSchema.parse(value)
        const { token } = await create.mutateAsync({ workspaceId: workspace.id, role })

        setInvite({ url: getInviteUrl(location.origin, token), role })
      })
    },
  })

  if (invite) {
    return (
      <>
        <DialogBody>
          <DialogHeader
            title="Share this link"
            description="Wend sends no email. Copy the link and send it to the person yourself."
          />

          <CopyInput aria-label="Invite link" value={invite.url} className="font-mono" />

          <Callout tone="warning">
            <CalloutText>
              Anyone who opens this link can join as {getRoleWithArticle(invite.role)}. It works
              once and expires in 7 days. It is suspended while you can't grant this role, and works
              again if you regain that right.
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
          title="Invite a member"
          description="Choose a role, and Wend makes a link to send to the person."
        />

        <form.AppField name="role">
          {field => (
            <field.RadioCardField
              label="Role"
              options={getGrantableRoles(workspace.role).map(role => ({
                value: role,
                label: ROLE_LABELS[role],
                description: ROLE_DESCRIPTIONS[role],
              }))}
            />
          )}
        </form.AppField>

        <form.FormError />
      </DialogBody>

      <DialogFooter>
        <DialogClose>Cancel</DialogClose>
        <form.SubmitButton>Create invite link</form.SubmitButton>
      </DialogFooter>
    </Form>
  )
}

interface InviteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function InviteDialog({ open, onOpenChange }: InviteDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <InviteFlow />
      </DialogContent>
    </Dialog>
  )
}
