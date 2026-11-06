import { Nav } from "@dirstack/ui/nav"
import { HomeIcon } from "~/web/components/icons"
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
    </Nav>
  )
}
