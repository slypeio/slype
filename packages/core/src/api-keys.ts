import { z } from "zod"
import { createTextSchema } from "./links"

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

export const APP_READ_SCOPES = [
  "links:read",
  "tags:read",
  "domains:read",
  "stats:read",
] as const satisfies readonly ApiKeyScope[]

export const APP_SCOPES = [
  ...APP_READ_SCOPES,
  "links:write",
  "tags:write",
] as const satisfies readonly ApiKeyScope[]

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
