import { keepPreviousData } from "@tanstack/react-query"
import { orpc } from "~/lib/api"
import { getDayRange } from "~/lib/stats"

interface StatsWorkspace {
  id: string
  timezone: string
}

export function getWorkspaceStatsQuery(workspace: StatsWorkspace, days?: number) {
  return orpc.stats.getWorkspace.queryOptions({
    input: { workspaceId: workspace.id, ...getDayRange(workspace.timezone, days) },
    placeholderData: keepPreviousData,
  })
}

export function getLinkStatsQuery(workspace: StatsWorkspace, linkId: string, days?: number) {
  return orpc.stats.getLink.queryOptions({
    input: { workspaceId: workspace.id, linkId, ...getDayRange(workspace.timezone, days) },
    placeholderData: keepPreviousData,
  })
}

export function getDomainStatsQuery(workspace: StatsWorkspace, domainId: string, days?: number) {
  return orpc.stats.getDomain.queryOptions({
    input: { workspaceId: workspace.id, domainId, ...getDayRange(workspace.timezone, days) },
    placeholderData: keepPreviousData,
  })
}
