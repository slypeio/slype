import type { PrismaClient } from "@slype/database/client"
import { getUsableInvite, parseInviteToken } from "./invites"

/** Who may create an account. `invite` needs an invite link, except for the first user. */
export const SIGN_UP_MODES = ["open", "invite"] as const

export type SignUpMode = (typeof SIGN_UP_MODES)[number]

const USED_INVITE_MESSAGE =
  "This invite link was already used to create an account. Sign in instead."

/** Why the server refuses a sign-up. The message is safe to show on the sign-up page. */
export class SignUpError extends Error {}

/** The `Verification` row that marks an invite as already used to create an account. */
function getSignUpInviteIdentifier(inviteId: string) {
  return `workspace-invite-sign-up:${inviteId}`
}

/** Whether a new account needs an invite: always on an `invite` instance, unless it has no users. */
export async function isInviteRequired(db: PrismaClient, mode: SignUpMode) {
  return mode === "invite" && (await db.user.count({ take: 1 })) > 0
}

interface SignUpCheck {
  db: PrismaClient
  mode: SignUpMode
  secret: string
  inviteToken: string | undefined
}

/**
 * Refuses a sign-up on an invite-only instance unless it carries a usable invite. Each invite
 * creates one account, so a leaked link cannot fill the instance with accounts. Accepting it stays
 * a separate step, and the invite still works for that.
 */
export async function assertSignUpAllowed({ db, mode, secret, inviteToken }: SignUpCheck) {
  if (!(await isInviteRequired(db, mode))) {
    return
  }

  if (!inviteToken) {
    throw new SignUpError(
      "Sign-up on this instance is by invite only. Ask a workspace admin for a link.",
    )
  }

  const invite = await getUsableInvite(db, secret, inviteToken)
  const used = await db.verification.findFirst({
    where: { identifier: getSignUpInviteIdentifier(invite.id) },
  })

  if (used) {
    throw new SignUpError(USED_INVITE_MESSAGE)
  }
}

interface InviteSignUp extends SignUpCheck {
  userId: string
}

/**
 * Marks the invite as used by the account just created. It runs after the insert, so a sign-up
 * that fails keeps its invite. Two sign-ups can pass the check with one invite, so the second to
 * get here loses its new account.
 */
export async function recordInviteSignUp({ db, mode, secret, inviteToken, userId }: InviteSignUp) {
  const invite =
    mode === "invite" && inviteToken ? parseInviteToken(secret, inviteToken) : undefined

  if (!invite) {
    return
  }

  const identifier = getSignUpInviteIdentifier(invite.id)

  try {
    // The lock makes two sign-ups with one link run one after the other.
    await db.$transaction(async transaction => {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${identifier}))`

      if (await transaction.verification.findFirst({ where: { identifier } })) {
        throw new SignUpError(USED_INVITE_MESSAGE)
      }

      await transaction.verification.create({
        data: { identifier, value: userId, expiresAt: new Date(invite.expiresAt) },
      })
    })
  } catch (error) {
    // Its sessions and account go with it.
    await db.user.delete({ where: { id: userId } })
    throw error
  }
}
