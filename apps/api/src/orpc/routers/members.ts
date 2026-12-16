import { ORPCError } from "@orpc/server"
import {
  canManageMember,
  getGrantableRoles,
  hasRole,
  MEMBER_ROLES,
  type MemberRole,
} from "@slype/core/members"
import type { Prisma } from "@slype/database/client"
import { z } from "zod"
import {
  assertInviteUsable,
  createInviteToken,
  getSpentInviteIdentifier,
  getUsableInvite,
  InviteError,
} from "../../lib/invites"
import { removeDomainAdministration } from "../grants"
import {
  authedProcedure,
  type Context,
  lockWorkspace,
  requireRole,
  workspaceInput,
} from "../procedures"

const memberInput = workspaceInput.extend({ userId: z.string().min(1).max(100) })
const tokenInput = z.object({ token: z.string().min(1).max(2048) })

interface MemberChange {
  workspaceId: string
  actorId: string
  targetId: string
}

/**
 * Takes the workspace's lock and loads both people in a member change. The role that middleware
 * read can be out of date by now, so every rule runs on what this returns.
 */
async function loadMemberChange(
  transaction: Prisma.TransactionClient,
  { workspaceId, actorId, targetId }: MemberChange,
) {
  await lockWorkspace(transaction, workspaceId)

  const members = await transaction.membership.findMany({
    where: { workspaceId, userId: { in: [actorId, targetId] } },
  })
  const actor = members.find(({ userId }) => userId === actorId)
  const target = members.find(({ userId }) => userId === targetId)

  if (!actor) {
    throw new ORPCError("FORBIDDEN", { message: "You do not have access to this workspace." })
  }

  if (!target) {
    throw new ORPCError("NOT_FOUND", { message: "That person is not in this workspace." })
  }

  return { actor, target }
}

/** Refuses a change that would leave the workspace with no owner. Needs the workspace's lock. */
async function assertAnotherOwner(
  transaction: Prisma.TransactionClient,
  workspaceId: string,
  targetRole: MemberRole,
) {
  if (targetRole !== "owner") {
    return
  }

  const owners = await transaction.membership.count({ where: { workspaceId, role: "owner" } })

  if (owners < 2) {
    throw new ORPCError("CONFLICT", {
      message: "A workspace needs an owner. Make someone else an owner first.",
    })
  }
}

/** Deleting the membership also removes that user's grants in this workspace. */
async function deleteMember(
  transaction: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
) {
  await transaction.membership.delete({
    where: { workspaceId_userId: { workspaceId, userId } },
  })
}

/** Runs an invite check, and answers 400 with its message when the link cannot be used. */
async function checkInvite<T>(check: () => Promise<T>) {
  try {
    return await check()
  } catch (error) {
    if (error instanceof InviteError) {
      throw new ORPCError("BAD_REQUEST", { message: error.message })
    }

    throw error
  }
}

function getInviteFromToken({ auth, db }: Context, token: string) {
  return checkInvite(() => getUsableInvite(db, auth.options.secret, token))
}

const list = authedProcedure
  .input(workspaceInput)
  .use(requireRole("member"))
  .handler(async ({ context }) => {
    const { db, workspace } = context
    const [members, keyCounts] = await Promise.all([
      db.membership.findMany({
        where: { workspaceId: workspace.id },
        include: { user: { select: { name: true, email: true } } },
        orderBy: { createdAt: "asc" },
      }),
      db.credential.groupBy({
        by: ["ownerId"],
        where: { apiKey: { isNot: null }, grants: { some: { workspaceId: workspace.id } } },
        _count: true,
      }),
    ])

    const countsByOwner = new Map(keyCounts.map(({ ownerId, _count }) => [ownerId, _count]))

    return members.map(({ userId, role, createdAt, user }) => ({
      userId,
      name: user.name,
      email: user.email,
      role,
      joinedAt: createdAt,
      apiKeyCount: countsByOwner.get(userId) ?? 0,
    }))
  })

const createInvite = authedProcedure
  .input(workspaceInput.extend({ role: z.enum(MEMBER_ROLES) }))
  .use(requireRole("admin"))
  .handler(({ context, input }) => {
    if (!getGrantableRoles(context.role).includes(input.role)) {
      throw new ORPCError("FORBIDDEN", { message: "Only an owner can invite an owner." })
    }

    const token = createInviteToken(context.auth.options.secret, {
      workspaceId: context.workspace.id,
      invitedById: context.user.id,
      role: input.role,
    })

    context.analytics.track({
      event: "invite_created",
      userId: context.user.id,
      properties: { workspaceId: context.workspace.id, role: input.role },
    })

    return { token, role: input.role }
  })

const getInvite = authedProcedure.input(tokenInput).handler(async ({ context, input }) => {
  const invite = await getInviteFromToken(context, input.token)
  const { workspace, user: inviter } = await context.db.membership.findUniqueOrThrow({
    where: {
      workspaceId_userId: { workspaceId: invite.workspaceId, userId: invite.invitedById },
    },
    include: { workspace: true, user: true },
  })
  const membership = await context.db.membership.findUnique({
    where: {
      workspaceId_userId: { workspaceId: invite.workspaceId, userId: context.user.id },
    },
  })

  return {
    workspaceName: workspace.name,
    inviterName: inviter.name,
    role: invite.role,
    isMember: membership !== null,
  }
})

const acceptInvite = authedProcedure.input(tokenInput).handler(async ({ context, input }) => {
  const { db, session, user, analytics } = context
  const invite = await getInviteFromToken(context, input.token)
  const { workspaceId, role } = invite

  const joined = await db.$transaction(async transaction => {
    await lockWorkspace(transaction, workspaceId)
    await checkInvite(() => assertInviteUsable(transaction, invite))

    const membership = await transaction.membership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
    })

    // Someone who already belongs keeps their role, and the link stays free for its real holder.
    if (membership) {
      return false
    }

    await transaction.membership.create({ data: { workspaceId, userId: user.id, role } })

    // A used link stays refused until it would have expired anyway, so a removed member cannot
    // rejoin with it.
    await transaction.verification.create({
      data: {
        identifier: getSpentInviteIdentifier(invite.id),
        value: user.id,
        expiresAt: new Date(invite.expiresAt),
      },
    })

    return true
  })

  await db.session.update({
    where: { id: session.id },
    data: { activeWorkspaceId: workspaceId },
  })

  if (joined) {
    analytics.track({
      event: "invite_accepted",
      userId: user.id,
      properties: { workspaceId, role },
    })
  }

  return { workspaceId }
})

const updateRole = authedProcedure
  .input(memberInput.extend({ role: z.enum(MEMBER_ROLES) }))
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    const { workspace, user } = context
    const { userId, role } = input

    await context.db.$transaction(async transaction => {
      const change = { workspaceId: workspace.id, actorId: user.id, targetId: userId }
      const { actor, target } = await loadMemberChange(transaction, change)

      if (!canManageMember(actor.role, target.role)) {
        throw new ORPCError("FORBIDDEN", { message: "Only an owner can change an owner." })
      }

      if (!getGrantableRoles(actor.role).includes(role)) {
        throw new ORPCError("FORBIDDEN", { message: "Only an owner can make someone an owner." })
      }

      if (role !== "owner") {
        await assertAnotherOwner(transaction, workspace.id, target.role)
      }

      await transaction.membership.update({ where: { id: target.id }, data: { role } })
      if (role === "member" && target.role !== "member") {
        await removeDomainAdministration(transaction, workspace.id, userId)
      }
    })
  })

const remove = authedProcedure
  .input(memberInput)
  .use(requireRole("admin"))
  .handler(async ({ context, input }) => {
    const { workspace, user } = context

    await context.db.$transaction(async transaction => {
      const change = { workspaceId: workspace.id, actorId: user.id, targetId: input.userId }
      const { actor, target } = await loadMemberChange(transaction, change)

      if (!canManageMember(actor.role, target.role)) {
        const message = hasRole(actor.role, "admin")
          ? "Only an owner can remove an owner."
          : "This action needs the admin role."

        throw new ORPCError("FORBIDDEN", { message })
      }

      await assertAnotherOwner(transaction, workspace.id, target.role)
      await deleteMember(transaction, workspace.id, target.userId)
    })
  })

const leave = authedProcedure
  .input(workspaceInput)
  .use(requireRole("member"))
  .handler(async ({ context }) => {
    const { workspace, user } = context

    await context.db.$transaction(async transaction => {
      const change = { workspaceId: workspace.id, actorId: user.id, targetId: user.id }
      const { target } = await loadMemberChange(transaction, change)

      await assertAnotherOwner(transaction, workspace.id, target.role)
      await deleteMember(transaction, workspace.id, user.id)
    })
  })

export const membersRouter = {
  list,
  createInvite,
  getInvite,
  acceptInvite,
  updateRole,
  remove,
  leave,
}
