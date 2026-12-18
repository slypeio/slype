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

export function getAppPermission(scope: string) {
  if (scope === "links:write") {
    return "Create and edit links"
  }
  if (scope === "tags:write") {
    return "Create and edit tags"
  }
  const read = APP_READ_SCOPES.find(value => value === scope)
  return read ? KEY_PERMISSIONS[read] : scope
}
