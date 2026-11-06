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

interface ConfirmDialogProps<Item> {
  /** The row the question is about. Null closes the dialog. */
  item: Item | null
  title: string
  description: (item: Item) => ReactNode
  /** The button's label, which repeats the question. */
  action: string
  tone?: ButtonProps["tone"]
  onClose: () => void
  onConfirm: (item: Item) => Promise<unknown>
  /** Runs after a failure. Answering true closes the dialog, because the question no longer holds. */
  onFailure?: (error: unknown) => Promise<boolean>
}

/** Asks before a change to one row. A failure stays in a toast, and the dialog stays open. */
export function ConfirmDialog<Item>({
  item,
  title,
  description,
  action,
  tone = "danger",
  onClose,
  onConfirm,
  onFailure,
}: ConfirmDialogProps<Item>) {
  // The row stays in the dialog through its closing animation.
  const shown = useDialogValue(item)
  const [isPending, setIsPending] = useState(false)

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

      if (await onFailure?.(error)) {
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
          <DialogHeader
            title={title}
            // A name with no spaces must wrap, or it pushes the warning out of the dialog.
            description={
              shown !== null && <span className="wrap-anywhere">{description(shown)}</span>
            }
          />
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
