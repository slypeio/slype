import type { MemberRole } from "@slype/core/members"

export const ROLE_LABELS: Record<MemberRole, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
}

export const ROLE_DESCRIPTIONS: Record<MemberRole, string> = {
  owner: "Everything an admin can do, and can also delete the workspace.",
  admin: "Manages domains, members and API keys.",
  member: "Creates and edits links and tags.",
}

const ROLES_WITH_ARTICLE: Record<MemberRole, string> = {
  owner: "an owner",
  admin: "an admin",
  member: "a member",
}

/** A role as it reads inside a sentence. */
export function getRoleWithArticle(role: MemberRole) {
  return ROLES_WITH_ARTICLE[role]
}

/** The link a new member opens. The dashboard shows it to copy, so no email provider is needed. */
export function getInviteUrl(origin: string, token: string) {
  return `${origin}/invite/${token}`
}

interface RemovalKeys {
  apiKeyCount: number
}

/** What removing someone also ends, so the person confirming knows before they do. */
export function getRemovalNote({ apiKeyCount }: RemovalKeys) {
  if (apiKeyCount === 0) {
    return "They lose access at once."
  }

  const keys =
    apiKeyCount === 1
      ? "the API key they created stops"
      : `the ${apiKeyCount} API keys they created stop`

  return `They lose access at once, and ${keys} working.`
}
