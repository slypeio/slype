import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import { MEMBER_ROLES, type MemberRole } from "@slype/core/members"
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
