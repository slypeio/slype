import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from "@underpin/ui/dialog"
import {
  WorkspaceForm,
  WorkspaceFormFields,
  WorkspaceFormSubmit,
} from "~/components/workspace-form"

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
          <DialogBody>
            <DialogHeader
              title="New workspace"
              description="A separate space with its own domains, links and members."
            />
            <WorkspaceFormFields />
          </DialogBody>

          <DialogFooter>
            <DialogClose>Cancel</DialogClose>
            <WorkspaceFormSubmit />
          </DialogFooter>
        </WorkspaceForm>
      </DialogContent>
    </Dialog>
  )
}
