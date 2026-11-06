import { Nav } from "@dirstack/ui/nav"
import { ChartIcon, HomeIcon, LinkIcon, SettingsIcon, TagIcon } from "~/web/components/icons"
import { NavLink } from "~/web/components/layout/nav-link"

interface SidebarNavProps {
  /** Runs on every row click, so the phone drawer can close. */
  onNavigate?: () => void
}

/** The rows the desktop rail and the phone drawer share. */
export function SidebarNav({ onNavigate }: SidebarNavProps) {
  return (
    <Nav aria-label="Workspace">
      <NavLink to="/" icon={<HomeIcon />} activeOptions={{ exact: true }} onClick={onNavigate}>
        Home
      </NavLink>
      <NavLink to="/links" icon={<LinkIcon />} onClick={onNavigate}>
        Links
      </NavLink>
      <NavLink to="/tags" icon={<TagIcon />} onClick={onNavigate}>
        Tags
      </NavLink>
      <NavLink to="/stats" icon={<ChartIcon />} onClick={onNavigate}>
        Stats
      </NavLink>
      <NavLink to="/settings" icon={<SettingsIcon />} onClick={onNavigate}>
        Settings
      </NavLink>
    </Nav>
  )
}
