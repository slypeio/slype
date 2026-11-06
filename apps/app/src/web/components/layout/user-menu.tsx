import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@dirstack/ui/menu"
import { NavButton, NavButtonSkeleton, NavIdentity } from "@dirstack/ui/nav-button"
import { ThemeSelect } from "@dirstack/ui/theme"
import { getErrorMessage } from "@dirstack/utils"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { ChevronsUpDownIcon, LogoutIcon } from "~/web/components/icons"
import { authClient, sessionQuery } from "~/web/lib/auth"

/** The account menu: who is signed in, the theme and sign out. */
export function UserMenu() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { data: session } = useQuery(sessionQuery)

  async function signOut() {
    const { error } = await authClient.signOut()

    if (error) {
      toast.error(getErrorMessage(error))
      return
    }

    // The session goes first, so the page guard lets the user leave before the cache empties.
    queryClient.setQueryData(sessionQuery.queryKey, null)
    await navigate({ to: "/sign-in" })
    queryClient.clear()
  }

  if (!session) {
    return <NavButtonSkeleton />
  }

  const { name, email } = session.user

  return (
    <Menu>
      <MenuTrigger
        render={
          <NavButton
            label={name}
            suffix={<ChevronsUpDownIcon className="ml-auto text-ink-muted" />}
          />
        }
      />

      <MenuContent align="start" side="top" label="Account" className="min-w-(--anchor-width)">
        <NavIdentity className="gap-0.5 p-2" name={name} detail={email} />

        <MenuSeparator />

        {/* A control, not a command, so arrow keys skip it and picking a theme keeps the menu open. */}
        <div className="flex items-center justify-between gap-2 px-2 py-0.5 text-control text-ink-secondary">
          Theme
          <ThemeSelect compact />
        </div>

        <MenuSeparator />

        <MenuItem onClick={() => void signOut()}>
          <LogoutIcon />
          Sign out
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}
