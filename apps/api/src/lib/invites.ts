import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import { getGrantableRoles, MEMBER_ROLES, type MemberRole } from "@slype/core/members"
import type { Prisma } from "@slype/database/client"
import { DAY_MS } from "@underpin/utils"
import { z } from "zod"

const INVITE_LIFETIME_MS = 7 * DAY_MS

// Keeps these signatures apart from anything else signed with the same secret.
const SIGNATURE_CONTEXT = "slype-workspace-invite"

const inviteSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  invitedById: z.string().min(1),
  role: z.enum(MEMBER_ROLES),
  expiresAt: z.number(),
})

export type Invite = z.infer<typeof inviteSchema>

interface NewInvite {
  workspaceId: string
  invitedById: string
  role: MemberRole
}

function sign(secret: string, payload: string) {
  return createHmac("sha256", secret).update(`${SIGNATURE_CONTEXT}:${payload}`).digest()
}

/**
 * Creates the token in an invite link. The holder of the link can join, so the token is the only
 * proof an invite needs. It never names an email address, because sign-up verifies none, and
 * anyone could register the invited address first.
 */
export function createInviteToken(secret: string, invite: NewInvite, now = Date.now()) {
  const payload = Buffer.from(
    JSON.stringify({ ...invite, id: randomUUID(), expiresAt: now + INVITE_LIFETIME_MS }),
  ).toString("base64url")

  return `${payload}.${sign(secret, payload).toString("base64url")}`
}

/** Returns the invite in a token, or nothing unless this server signed it. Expiry is the caller's. */
export function parseInviteToken(secret: string, token: string): Invite | undefined {
  const [payload, signature, ...rest] = token.split(".")

  if (!payload || !signature || rest.length > 0) {
    return
  }

  const expected = sign(secret, payload)
  const actual = Buffer.from(signature, "base64url")

  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return
  }

  try {
    const { data } = inviteSchema.safeParse(
      JSON.parse(Buffer.from(payload, "base64url").toString()),
    )

    return data
  } catch {}
}

/** The `Verification` row that marks an invite as used. */
export function getSpentInviteIdentifier(inviteId: string) {
  return `workspace-invite:${inviteId}`
}

/** Why an invite link cannot be used. Its message is safe to show to whoever holds the link. */
export class InviteError extends Error {}

/**
 * An invite ends when someone uses it. It is suspended while its inviter cannot grant its role, and
 * works again if they regain that right, because nothing records the suspension.
 */
export async function assertInviteUsable(
  db: Prisma.TransactionClient,
  invite: Omit<Invite, "expiresAt">,
) {
  const { workspaceId, invitedById, role } = invite
  const inviter = await db.membership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: invitedById } },
  })

  if (!inviter || !getGrantableRoles(inviter.role).includes(role)) {
    throw new InviteError(
      "This invite link is suspended, because its sender can't grant this role right now.",
    )
  }

  const spent = await db.verification.findFirst({
    where: { identifier: getSpentInviteIdentifier(invite.id) },
  })

  if (spent) {
    throw new InviteError("This invite link was already used. Ask for a new one.")
  }
}

/** Loads the invite in a token, and refuses one that can no longer be used. */
export async function getUsableInvite(db: Prisma.TransactionClient, secret: string, token: string) {
  const invite = parseInviteToken(secret, token)

  if (!invite) {
    throw new InviteError("This invite link is not valid. Ask for a new one.")
  }

  if (invite.expiresAt < Date.now()) {
    throw new InviteError("This invite link has expired. Ask for a new one.")
  }

  await assertInviteUsable(db, invite)

  return invite
}
