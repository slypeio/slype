import { ORPCError } from "@orpc/server"
import {
  canManageMember,
  getGrantableRoles,
  hasRole,
  MEMBER_ROLES,
  type MemberRole,
} from "@wend/core/members"
import type { Prisma } from "@wend/database/client"
import { z } from "zod"
import { createInviteToken, getSpentInviteIdentifier, parseInviteToken } from "~/server/invites"
import {
  authedProcedure,
  type Context,
  lockWorkspace,
  requireRole,
  workspaceInput,
} from "~/server/rpc/procedures"

const memberInput = workspaceInput.extend({ userId: z.string().min(1).max(100) })
const tokenInput = z.object({ token: z.string().min(1).max(2048) })

const INVALID_INVITE_MESSAGE = "This invite link is not valid. Ask for a new one."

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

/**
 * Removes a member and the API keys they created, so a copied key stops working with them. The
 * membership goes first: `apiKeys.create` holds a lock on it, so a key made during this removal is
 * either committed before the delete below, or refused.
 */
async function deleteMember(
  transaction: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
) {
  await transaction.membership.delete({
    where: { workspaceId_userId: { workspaceId, userId } },
  })
  await transaction.apiKey.deleteMany({ where: { workspaceId, createdById: userId } })
}

/** Loads the invite in a token, and refuses one that can no longer be used. */
async function getUsableInvite({ auth, db }: Context, token: string) {
  const invite = parseInviteToken(auth.options.secret, token)

  if (!invite) {
    throw new ORPCError("BAD_REQUEST", { message: INVALID_INVITE_MESSAGE })
  }

  if (invite.expiresAt < Date.now()) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This invite link has expired. Ask for a new one.",
    })
  }

  await assertInviteUsable(db, invite)

  return invite
}

interface InviteRef {
  id: string
  workspaceId: string
  invitedById: string
  role: MemberRole
}

/**
 * An invite ends when someone uses it. It is suspended while its inviter cannot grant its role, and
 * works again if they regain that right, because nothing records the suspension.
 */
async function assertInviteUsable(db: Prisma.TransactionClient, invite: InviteRef) {
  const { workspaceId, invitedById, role } = invite
  const inviter = await db.membership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: invitedById } },
  })

  if (!inviter || !getGrantableRoles(inviter.role).includes(role)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This invite link is suspended, because its sender can't grant this role right now.",
    })
  }

  const spent = await db.verification.findFirst({
    where: { identifier: getSpentInviteIdentifier(invite.id) },
  })

  if (spent) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This invite link was already used. Ask for a new one.",
    })
  }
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
      db.apiKey.groupBy({
        by: ["createdById"],
        where: { workspaceId: workspace.id },
        _count: true,
      }),
    ])

    return members.map(({ userId, role, createdAt, user }) => ({
      userId,
      name: user.name,
      email: user.email,
      role,
      joinedAt: createdAt,
      apiKeyCount: keyCounts.find(({ createdById }) => createdById === userId)?._count ?? 0,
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

    return { token, role: input.role }
  })

const getInvite = authedProcedure.input(tokenInput).handler(async ({ context, input }) => {
  const invite = await getUsableInvite(context, input.token)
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
  const { db, session, user } = context
  const invite = await getUsableInvite(context, input.token)
  const { workspaceId, role } = invite

  await db.$transaction(async transaction => {
    await lockWorkspace(transaction, workspaceId)
    await assertInviteUsable(transaction, invite)

    const membership = await transaction.membership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
    })

    // Someone who already belongs keeps their role, and the link stays free for its real holder.
    if (membership) {
      return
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
  })

  await db.session.update({
    where: { id: session.id },
    data: { activeWorkspaceId: workspaceId },
  })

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
