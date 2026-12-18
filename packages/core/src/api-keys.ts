import { z } from "zod"
import { createTextSchema } from "./links"

/** Read covers links, tags, domains and stats. Write adds changes, and domain changes need an admin. */
export const ACCESS_LEVELS = ["read", "write"] as const

export type AccessLevel = (typeof ACCESS_LEVELS)[number]

export const workspaceGrantSchema = z.object({
  workspaceId: z.uuid(),
  access: z.enum(ACCESS_LEVELS),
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
