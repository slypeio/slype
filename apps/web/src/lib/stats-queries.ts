import { keepPreviousData } from "@tanstack/react-query"
import { orpc } from "~/lib/api"
import { getDayRange } from "~/lib/stats"

interface StatsWorkspace {
  id: string
  timezone: string
}

export function getWorkspaceStatsQuery(workspace: StatsWorkspace, days?: number) {
  return orpc.stats.workspace.queryOptions({
    input: { workspaceId: workspace.id, ...getDayRange(workspace.timezone, days) },
    placeholderData: keepPreviousData,
  })
}

export function getLinkStatsQuery(workspace: StatsWorkspace, linkId: string, days?: number) {
  return orpc.stats.link.queryOptions({
    input: { workspaceId: workspace.id, linkId, ...getDayRange(workspace.timezone, days) },
    placeholderData: keepPreviousData,
  })
}

export function getDomainStatsQuery(workspace: StatsWorkspace, domainId: string, days?: number) {
  return orpc.stats.domain.queryOptions({
    input: { workspaceId: workspace.id, domainId, ...getDayRange(workspace.timezone, days) },
    placeholderData: keepPreviousData,
  })
}
