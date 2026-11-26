import type { PrismaClient } from "@slype/database/client"
import { getUsableInvite } from "./invites"

/** Who may create an account. `invite` needs an invite link, except for the first user. */
export const SIGN_UP_MODES = ["open", "invite"] as const

export type SignUpMode = (typeof SIGN_UP_MODES)[number]

interface SignUpCheck {
  db: PrismaClient
  mode: SignUpMode
  secret: string
  inviteToken: unknown
}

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

/**
 * Refuses a sign-up on an invite-only instance unless it carries a usable invite. Each invite
 * creates one account, so a leaked link cannot fill the instance with accounts. Accepting it stays
 * a separate step, and the invite still works for that.
 */
export async function assertSignUpAllowed({ db, mode, secret, inviteToken }: SignUpCheck) {
  if (!(await isInviteRequired(db, mode))) {
    return
  }

  if (typeof inviteToken !== "string" || !inviteToken) {
    throw new SignUpError(
      "Sign-up on this instance is by invite only. Ask a workspace admin for a link.",
    )
  }

  const invite = await getUsableInvite(db, secret, inviteToken)
  const identifier = getSignUpInviteIdentifier(invite.id)

  // The lock makes two sign-ups with one link run one after the other, so only one sees it unused.
  await db.$transaction(async transaction => {
    await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${identifier}))`

    const used = await transaction.verification.findFirst({ where: { identifier } })

    if (used) {
      throw new SignUpError(
        "This invite link was already used to create an account. Sign in instead.",
      )
    }

    await transaction.verification.create({
      data: { identifier, value: invite.workspaceId, expiresAt: new Date(invite.expiresAt) },
    })
  })
}
