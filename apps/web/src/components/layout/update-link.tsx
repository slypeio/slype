import { useQuery } from "@tanstack/react-query"
import { ArrowUpIcon } from "@underpin/ui/icons"
import { NavLink } from "@underpin/ui/nav"
import { orpc } from "~/lib/api"

/** Links to the release notes when the server's update check found a newer release. */
export function UpdateLink() {
  const { data: update } = useQuery(orpc.instance.getUpdate.queryOptions())

  if (!update) {
    return null
  }

  return (
    <NavLink icon={<ArrowUpIcon />} href={update.releaseUrl} target="_blank" rel="noreferrer">
      Update to {update.version}
    </NavLink>
  )
}
