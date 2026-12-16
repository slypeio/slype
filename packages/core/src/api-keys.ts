import { z } from "zod"
import { createTextSchema } from "./links"
import { hasRole, type MemberRole } from "./members"

export const API_KEY_SCOPES = [
  "links:read",
  "links:write",
  "tags:read",
  "tags:write",
  "domains:read",
  "domains:write",
  "stats:read",
] as const

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number]

export const workspaceGrantSchema = z.object({
  workspaceId: z.uuid(),
  domainId: z.uuid().nullable(),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1, "Choose at least one permission per workspace."),
})

export type WorkspaceGrant = z.infer<typeof workspaceGrantSchema>

export const apiKeySchema = z.object({
  name: createTextSchema(100, "Enter a name."),
  grants: z
    .array(workspaceGrantSchema)
    .min(1, "Choose at least one workspace.")
    .refine(
      grants => new Set(grants.map(grant => grant.workspaceId)).size === grants.length,
      "Choose each workspace only once.",
    ),
})

/** Domain administration follows the owner's current role, even for an older key. */
export function getEffectiveScopes(scopes: string[], role: MemberRole) {
  return API_KEY_SCOPES.filter(
    scope => scopes.includes(scope) && (scope !== "domains:write" || hasRole(role, "admin")),
  )
}
