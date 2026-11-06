import { Button, type ButtonProps } from "@dirstack/ui/button"
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  useDialogValue,
} from "@dirstack/ui/dialog"
import { getErrorMessage } from "@dirstack/utils"
import { type ReactNode, useState } from "react"
import { toast } from "sonner"
import { isStaleWrite } from "~/web/lib/errors"
import { useInvalidateLinks } from "~/web/lib/link-queries"

interface ConfirmDialogProps<Item> {
  /** The row the question is about. Null closes the dialog. */
  item: Item | null
  title: string
  description: (item: Item) => ReactNode
  /** The button's label, which repeats the question. */
  action: string
  /** Danger for a loss, neutral for a change that can be undone. */
  tone?: ButtonProps["tone"]
  onClose: () => void
  onConfirm: (item: Item) => Promise<unknown>
}

/**
 * Asks before a change to one row. A failure shows in a toast and the dialog stays open to try
 * again, unless the row changed elsewhere: the list then reloads and the question no longer holds.
 */
export function ConfirmDialog<Item>({
  item,
  title,
  description,
  action,
  tone = "danger",
  onClose,
  onConfirm,
}: ConfirmDialogProps<Item>) {
  // The row stays in the dialog through its closing animation.
  const shown = useDialogValue(item)
  const [isPending, setIsPending] = useState(false)
  const invalidate = useInvalidateLinks()

  async function confirm() {
    if (item === null) {
      return
    }

    setIsPending(true)

    try {
      await onConfirm(item)
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error))

      if (isStaleWrite(error)) {
        await invalidate()
        onClose()
      }
    } finally {
      setIsPending(false)
    }
  }

  return (
    <Dialog open={item !== null} onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogBody>
          <DialogHeader title={title} description={shown !== null && description(shown)} />
        </DialogBody>

        <DialogFooter>
          <DialogClose>Cancel</DialogClose>
          <Button tone={tone} isPending={isPending} onClick={() => void confirm()}>
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
