import { EntityAvatar } from "@underpin/ui/entity-avatar"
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
} from "@underpin/ui/menu"
import { NavButton } from "@underpin/ui/nav-button"
import { getErrorMessage } from "@underpin/utils"
import { useState } from "react"
import { toast } from "sonner"
import { ChevronsUpDownIcon, PlusIcon } from "~/components/icons"
import { WorkspaceDialog } from "~/components/layout/workspace-dialog"
import { findWorkspaceIconUrl } from "~/lib/workspace-icons"
import { useCurrentWorkspace, useSwitchWorkspace, useWorkspaces } from "~/lib/workspaces"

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
              avatar={findWorkspaceIconUrl(current)}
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
                  <EntityAvatar
                    size="sm"
                    name={workspace.name}
                    src={findWorkspaceIconUrl(workspace)}
                  />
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
