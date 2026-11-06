export const API_KEY_SCOPES = ["links:read", "links:write", "tags:read", "tags:write"] as const

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number]
