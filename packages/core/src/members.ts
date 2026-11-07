export const MEMBER_ROLES = ["owner", "admin", "member"] as const

export type MemberRole = (typeof MEMBER_ROLES)[number]

const ROLE_RANKS: Record<MemberRole, number> = { member: 0, admin: 1, owner: 2 }

/** Whether `role` holds `minimumRole` or a higher one. */
export function hasRole(role: MemberRole, minimumRole: MemberRole) {
  return ROLE_RANKS[role] >= ROLE_RANKS[minimumRole]
}

/** The roles `role` may hand out, in an invite or a role change. Only an owner grants owner. */
export function getGrantableRoles(role: MemberRole): MemberRole[] {
  return MEMBER_ROLES.filter(grantable => hasRole(role, "admin") && hasRole(role, grantable))
}

/** Whether `role` may change or remove someone who holds `targetRole`. */
export function canManageMember(role: MemberRole, targetRole: MemberRole) {
  return hasRole(role, "admin") && hasRole(role, targetRole)
}
