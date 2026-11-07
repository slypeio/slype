import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  useDialogValue,
} from "@dirstack/ui/dialog"
import { Form } from "@dirstack/ui/form"
import { useMutation } from "@tanstack/react-query"
import { tagNameSchema } from "@wend/core/links"
import { toast } from "sonner"
import { z } from "zod"
import { setFieldError, submit, useAppForm } from "~/web/components/form"
import { orpc } from "~/web/lib/api"
import { isConflict } from "~/web/lib/errors"
import { useInvalidateLinks, useRefreshStaleRows } from "~/web/lib/link-queries"
import type { TagItem } from "~/web/lib/links"

const tagFormSchema = z.object({ name: tagNameSchema })

interface TagFormProps {
  workspaceId: string
  /** The tag to rename. Left out, the form creates one. */
  tag?: TagItem
  onClose: () => void
}

interface TagDialogProps extends Omit<TagFormProps, "tag"> {
  /** What the dialog is open for. An object with no tag is a new tag, and null closes it. */
  target: { tag?: TagItem } | null
}

function TagForm({ workspaceId, tag, onClose }: TagFormProps) {
  const invalidate = useInvalidateLinks()
  const refreshStaleRows = useRefreshStaleRows()
  const create = useMutation(orpc.tags.create.mutationOptions())
  const update = useMutation(orpc.tags.update.mutationOptions())

  const form = useAppForm({
    defaultValues: { name: tag?.name ?? "" },
    validators: { onDynamic: tagFormSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        const { name } = tagFormSchema.parse(value)

        try {
          if (tag) {
            await update.mutateAsync({ workspaceId, tagId: tag.id, name })
          } else {
            await create.mutateAsync({ workspaceId, name })
          }
        } catch (error) {
          await refreshStaleRows(error)

          if (!isConflict(error)) {
            throw error
          }

          setFieldError(formApi, "name", "That tag already exists.")
          return
        }

        await invalidate()
        toast.success(tag ? "Tag saved" : "Tag created")
        onClose()
      })
    },
  })

  return (
    <Form form={form} className="contents">
      <DialogBody>
        <DialogHeader title={tag ? "Edit tag" : "New tag"} />

        <form.AppField name="name">
          {field => (
            <field.TextField
              label="Name"
              autoComplete="off"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- The user just opened this dialog to type here.
              autoFocus
              maxLength={50}
            />
          )}
        </form.AppField>

        <form.FormError />
      </DialogBody>

      <DialogFooter>
        <DialogClose>Cancel</DialogClose>
        <form.SubmitButton>{tag ? "Save tag" : "Create tag"}</form.SubmitButton>
      </DialogFooter>
    </Form>
  )
}

/** New tag and Edit tag. */
export function TagDialog({ target, workspaceId, onClose }: TagDialogProps) {
  // The tag stays in the form through the closing animation.
  const shown = useDialogValue(target)

  return (
    <Dialog open={target !== null} onOpenChange={next => !next && onClose()}>
      <DialogContent>
        <TagForm workspaceId={workspaceId} tag={shown?.tag} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}
