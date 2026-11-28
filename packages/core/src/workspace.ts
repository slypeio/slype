import { z } from "zod"

const workspaceNameSchema = z.string().trim().min(1, "Enter a name.").max(100)

// `Workspace.slug` compares with case, so only lowercase slugs are accepted.
const workspaceSlugSchema = z
  .string()
  .min(2, "Use at least 2 characters.")
  .max(48, "Use at most 48 characters.")
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, numbers and single hyphens.")

export const newWorkspaceSchema = z.object({
  name: workspaceNameSchema,
  slug: workspaceSlugSchema,
})

/** A change to a workspace's name, slug or both. */
export const workspaceUpdateSchema = newWorkspaceSchema.partial()

/** The largest icon the server stores. A 128 pixel WebP or JPEG is far smaller. */
export const WORKSPACE_ICON_MAX_BYTES = 64 * 1024
