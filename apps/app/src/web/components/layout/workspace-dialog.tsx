import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from "@dirstack/ui/dialog"
import { WorkspaceForm } from "~/web/components/workspace-form"

interface WorkspaceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** New workspace. The form is a child of the popup, so every opening starts empty. */
export function WorkspaceDialog({ open, onOpenChange }: WorkspaceDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <WorkspaceForm className="contents" onCreated={() => onOpenChange(false)}>
          {(fields, submitButton) => (
            <>
              <DialogBody>
                <DialogHeader
                  title="New workspace"
                  description="A separate space with its own domains, links and members."
                />
                {fields}
              </DialogBody>

              <DialogFooter>
                <DialogClose>Cancel</DialogClose>
                {submitButton}
              </DialogFooter>
            </>
          )}
        </WorkspaceForm>
      </DialogContent>
    </Dialog>
  )
}
