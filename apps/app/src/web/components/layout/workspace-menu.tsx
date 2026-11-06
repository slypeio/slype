import { EntityAvatar } from "@dirstack/ui/entity-avatar"
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@dirstack/ui/menu"
import { NavButton } from "@dirstack/ui/nav-button"
import { getErrorMessage } from "@dirstack/utils"
import { useState } from "react"
import { toast } from "sonner"
import { ChevronsUpDownIcon, PlusIcon } from "~/web/components/icons"
import { WorkspaceDialog } from "~/web/components/layout/workspace-dialog"
import { useCurrentWorkspace, useSwitchWorkspace, useWorkspaces } from "~/web/lib/workspaces"

/** The workspace switcher: the current workspace, the others, and the way to add one. */
export function WorkspaceMenu() {
  const workspaces = useWorkspaces()
  const current = useCurrentWorkspace()
  const switchWorkspace = useSwitchWorkspace()
  const [isDialogOpen, setIsDialogOpen] = useState(false)

  if (!current) {
    return null
  }

  function handleSwitch(workspaceId: string) {
    if (workspaceId === current?.id) {
      return
    }

    switchWorkspace.mutate(
      { workspaceId },
      { onError: error => toast.error(getErrorMessage(error)) },
    )
  }

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <NavButton
              label={current.name}
              variant="outline"
              suffix={<ChevronsUpDownIcon className="ml-auto text-ink-muted" />}
            />
          }
        />

        <MenuContent align="start" label="Workspaces" className="min-w-(--anchor-width)">
          <MenuGroup>
            <MenuGroupLabel>Workspaces</MenuGroupLabel>

            <MenuRadioGroup value={current.id} onValueChange={handleSwitch}>
              {workspaces.map(workspace => (
                <MenuRadioItem key={workspace.id} value={workspace.id} closeOnClick>
                  <EntityAvatar size="sm" name={workspace.name} />
                  <span className="truncate">{workspace.name}</span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>

          <MenuSeparator />

          <MenuItem onClick={() => setIsDialogOpen(true)}>
            <PlusIcon />
            New workspace…
          </MenuItem>
        </MenuContent>
      </Menu>

      <WorkspaceDialog open={isDialogOpen} onOpenChange={setIsDialogOpen} />
    </>
  )
}
