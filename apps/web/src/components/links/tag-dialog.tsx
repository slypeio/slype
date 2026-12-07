import { tagColorSchema, tagNameSchema } from "@slype/core/links"
import { useMutation } from "@tanstack/react-query"
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  useDialogValue,
} from "@underpin/ui/dialog"
import { Form } from "@underpin/ui/form"
import { toast } from "sonner"
import { z } from "zod"
import { setFieldError, submit, useAppForm } from "~/components/form"
import { TagColorField } from "~/components/links/tag-color-field"
import { orpc } from "~/lib/api"
import { isConflict } from "~/lib/errors"
import { useInvalidateLinks, useRefreshStaleRows } from "~/lib/link-queries"
import type { TagItem } from "~/lib/links"

const tagFormSchema = z.object({ name: tagNameSchema, color: tagColorSchema })

interface TagFormProps {
  workspaceId: string
  /** The tag to edit. Left out, the form creates one. */
  tag?: TagItem
  onClose: () => void
}

function TagForm({ workspaceId, tag, onClose }: TagFormProps) {
  const invalidate = useInvalidateLinks()
  const refreshStaleRows = useRefreshStaleRows()
  const create = useMutation(orpc.tags.create.mutationOptions())
  const update = useMutation(orpc.tags.update.mutationOptions())

  const form = useAppForm({
    defaultValues: { name: tag?.name ?? "", color: tag?.color ?? "blue" },
    validators: { onDynamic: tagFormSchema },
    onSubmit: ({ value, formApi }) => {
      return submit(formApi, async () => {
        const { name, color } = tagFormSchema.parse(value)

        try {
          if (tag) {
            await update.mutateAsync({ workspaceId, tagId: tag.id, name, color })
          } else {
            await create.mutateAsync({ workspaceId, name, color })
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
              isRequired
              autoComplete="off"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- The user just opened this dialog to type here.
              autoFocus
              maxLength={50}
            />
          )}
        </form.AppField>

        <form.AppField name="color">{() => <TagColorField />}</form.AppField>

        <form.FormError />
      </DialogBody>

      <DialogFooter>
        <DialogClose>Cancel</DialogClose>
        <form.SubmitButton>{tag ? "Save tag" : "Create tag"}</form.SubmitButton>
      </DialogFooter>
    </Form>
  )
}

interface TagDialogProps extends Omit<TagFormProps, "tag"> {
  /** What the dialog is open for. An object with no tag is a new tag, and null closes it. */
  target: { tag?: TagItem } | null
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
