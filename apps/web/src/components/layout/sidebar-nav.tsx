import { Link } from "@tanstack/react-router"
import { Nav, NavLabel, NavLink } from "@underpin/ui/nav"
import type { ReactNode } from "react"
import { ChartIcon, GlobeIcon, LinkIcon, SettingsIcon, TagIcon } from "~/components/icons"

/** The rows the desktop rail and the phone drawer share. */
export function SidebarNav() {
  return (
    <Nav aria-label="Main" className="gap-4">
      <div className="flex flex-col gap-0.5">
        <NavLink icon={<LinkIcon />} render={<Link to="/links" />}>
          Links
        </NavLink>
        <NavLink icon={<GlobeIcon />} render={<Link to="/domains" />}>
          Domains
        </NavLink>
        <NavLink icon={<ChartIcon />} render={<Link to="/stats" />}>
          Analytics
        </NavLink>
      </div>

      <NavGroup label="Library">
        <NavLink icon={<TagIcon />} render={<Link to="/tags" />}>
          Tags
        </NavLink>
      </NavGroup>
    </Nav>
  )
}

/** The workspace's settings row, pinned in the rail's footer above the account menu. */
export function SettingsNavLink() {
  return (
    <NavLink icon={<SettingsIcon />} render={<Link to="/settings" />}>
      Settings
    </NavLink>
  )
}

interface NavGroupProps {
  label: string
  children: ReactNode
}

/** A run of rows under a muted label. */
function NavGroup({ label, children }: NavGroupProps) {
  return (
    <div className="flex flex-col gap-0.5">
      <NavLabel>{label}</NavLabel>
      {children}
    </div>
  )
}
