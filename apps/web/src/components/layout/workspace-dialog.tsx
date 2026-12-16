import { Dialog, DialogContent, FormDialogBody } from "@underpin/ui/dialog"
import {
  WorkspaceForm,
  WorkspaceFormFields,
  WorkspaceFormSubmit,
} from "~/components/workspace-form"

interface WorkspaceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function WorkspaceDialog({ open, onOpenChange }: WorkspaceDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <WorkspaceForm className="contents" onCreated={() => onOpenChange(false)}>
          <FormDialogBody
            title="New workspace"
            description="A separate space with its own domains, links and members."
            submit={<WorkspaceFormSubmit />}
          >
            <WorkspaceFormFields />
          </FormDialogBody>
        </WorkspaceForm>
      </DialogContent>
    </Dialog>
  )
}
