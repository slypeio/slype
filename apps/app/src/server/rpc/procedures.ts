import { ORPCError, os } from "@orpc/server"
import type { MembershipRole, PrismaClient } from "@wend/database/client"
import { z } from "zod"
import type { Auth } from "~/server/auth"

export interface Context {
  db: PrismaClient
  auth: Auth
  headers: Headers
}

type Session = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>

interface AuthedContext extends Context, Session {}

const ROLE_RANKS: Record<MembershipRole, number> = { member: 0, admin: 1, owner: 2 }

export const publicProcedure = os.$context<Context>()

/** A procedure that answers 401 unless the caller has a valid session. */
export const authedProcedure = publicProcedure.use(async ({ context, next }) => {
  // A refresh here would extend the session row without sending the browser a renewed cookie.
  const session = await context.auth.api.getSession({
    headers: context.headers,
    query: { disableRefresh: true },
  })

  if (!session) {
    throw new ORPCError("UNAUTHORIZED", { message: "Sign in to continue." })
  }

  return next({ context: session })
})

/** The input every workspace procedure starts from. Extend it for procedures that take more. */
export const workspaceInput = z.object({ workspaceId: z.uuid() })

/**
 * Loads the workspace named in the input and answers 403 unless the caller holds `minimumRole` or
 * higher. A workspace that does not exist gets the same 403, so an ID reveals nothing to a stranger.
 * Use it after `.input()`, on every procedure that reads or writes workspace data.
 */
export function requireRole(minimumRole: MembershipRole) {
  return os
    .$context<AuthedContext>()
    .middleware(async ({ context, next }, input: z.infer<typeof workspaceInput>) => {
      const membership = await context.db.membership.findUnique({
        where: {
          workspaceId_userId: { workspaceId: input.workspaceId, userId: context.user.id },
        },
        include: { workspace: true },
      })

      if (!membership) {
        throw new ORPCError("FORBIDDEN", { message: "You do not have access to this workspace." })
      }

      if (ROLE_RANKS[membership.role] < ROLE_RANKS[minimumRole]) {
        throw new ORPCError("FORBIDDEN", { message: `This action needs the ${minimumRole} role.` })
      }

      return next({ context: { workspace: membership.workspace, role: membership.role } })
    })
}
