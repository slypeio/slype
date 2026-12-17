import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ChevronsUpDownIcon, KeyIcon, LogoutIcon } from "@underpin/ui/icons"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@underpin/ui/menu"
import { NavButton, NavButtonSkeleton, NavIdentity } from "@underpin/ui/nav-button"
import { ThemeSelect } from "@underpin/ui/theme"
import { PlugIcon } from "~/components/icons"
import { sessionQuery, signOut } from "~/lib/auth"

export function UserMenu() {
  const { data: session } = useQuery(sessionQuery)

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

        <MenuItem render={<Link to="/account/api-keys" />}>
          <KeyIcon />
          API keys
        </MenuItem>

        <MenuItem render={<Link to="/account/connected-apps" />}>
          <PlugIcon />
          Connected apps
        </MenuItem>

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
