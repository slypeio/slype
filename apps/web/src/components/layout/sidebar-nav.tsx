import { Link } from "@tanstack/react-router"
import { Nav, NavLink } from "@underpin/ui/nav"
import { ChartIcon, LinkIcon, SettingsIcon, TagIcon } from "~/components/icons"

/** The rows the desktop rail and the phone drawer share. */
export function SidebarNav() {
  return (
    <Nav aria-label="Workspace">
      <NavLink icon={<LinkIcon />} render={<Link to="/links" />}>
        Links
      </NavLink>
      <NavLink icon={<TagIcon />} render={<Link to="/tags" />}>
        Tags
      </NavLink>
      <NavLink icon={<ChartIcon />} render={<Link to="/stats" />}>
        Stats
      </NavLink>
      <NavLink icon={<SettingsIcon />} render={<Link to="/settings" />}>
        Settings
      </NavLink>
    </Nav>
  )
}
