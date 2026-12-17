import { APP_READ_SCOPES, type ApiKeyScope } from "@slype/core/api-keys"

export const KEY_PERMISSIONS: Record<ApiKeyScope, string> = {
  "links:read": "Read links",
  "links:write": "Manage links",
  "tags:read": "Read tags",
  "tags:write": "Manage tags",
  "domains:read": "List domains",
  "domains:write": "Manage domains",
  "stats:read": "Read click stats",
}

export function getAppPermission(scope: string, domainId: string | null) {
  if (scope === "links:write") {
    return "Create and edit links"
  }
  if (scope === "tags:write") {
    return domainId ? "Create workspace tags" : "Create and edit tags"
  }

  if (scope === "tags:read" && domainId) {
    return "Read all workspace tags"
  }

  const read = APP_READ_SCOPES.find(value => value === scope)
  return read ? KEY_PERMISSIONS[read] : scope
}
