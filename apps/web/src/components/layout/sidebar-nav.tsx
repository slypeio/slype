import { Link } from "@tanstack/react-router"
import { Nav, NavLabel, NavLink } from "@underpin/ui/nav"
import type { ReactNode } from "react"
import { ChartIcon, GlobeIcon, LinkIcon, SettingsIcon, TagIcon } from "~/components/icons"

/** The rows the desktop rail and the phone drawer share, in labelled groups. */
export function SidebarNav() {
  return (
    <Nav aria-label="Main" className="gap-4">
      <NavGroup>
        <NavLink icon={<LinkIcon />} render={<Link to="/links" />}>
          Links
        </NavLink>
        <NavLink icon={<GlobeIcon />} render={<Link to="/domains" />}>
          Domains
        </NavLink>
      </NavGroup>

      <NavGroup label="Insights">
        <NavLink icon={<ChartIcon />} render={<Link to="/stats" />}>
          Analytics
        </NavLink>
      </NavGroup>

      <NavGroup label="Library">
        <NavLink icon={<TagIcon />} render={<Link to="/tags" />}>
          Tags
        </NavLink>
      </NavGroup>

      <NavGroup label="Workspace">
        <NavLink icon={<SettingsIcon />} render={<Link to="/settings" />}>
          Settings
        </NavLink>
      </NavGroup>
    </Nav>
  )
}

interface NavGroupProps {
  label?: string
  children: ReactNode
}

/** A run of rows under an optional muted label. */
function NavGroup({ label, children }: NavGroupProps) {
  return (
    <div className="flex flex-col gap-0.5">
      {label && <NavLabel>{label}</NavLabel>}
      {children}
    </div>
  )
}
