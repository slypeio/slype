import { orpc } from "~/web/lib/api"
import { getDayRange } from "~/web/lib/stats"

// A route's loader and its page both build their query here, so the two always share a cache key.

export function workspaceStatsQuery(workspaceId: string, days?: number) {
  return orpc.stats.workspace.queryOptions({ input: { workspaceId, ...getDayRange(days) } })
}

export function linkStatsQuery(workspaceId: string, linkId: string, days?: number) {
  return orpc.stats.link.queryOptions({ input: { workspaceId, linkId, ...getDayRange(days) } })
}

export function domainStatsQuery(workspaceId: string, domainId: string, days?: number) {
  return orpc.stats.domain.queryOptions({ input: { workspaceId, domainId, ...getDayRange(days) } })
}
