import type { PrismaClient } from "@slype/database/client"
import { betterAuth } from "better-auth"
import { prismaAdapter } from "better-auth/adapters/prisma"
import { APIError } from "better-auth/api"
import type { Analytics } from "../services/analytics/client"
import { InviteError } from "./invites"
import { createOAuth } from "./oauth"
import { assertSignUpAllowed, recordInviteSignUp, SignUpError, type SignUpMode } from "./sign-up"

interface AuthOptions {
  db: PrismaClient
  secret: string
  baseURL: string
  signUpMode?: SignUpMode // Defaults to `open`.
  rateLimitEnabled?: boolean // Defaults to on only under `NODE_ENV=production`.
  analytics?: Pick<Analytics, "track">
}

/** The invite token a sign-up sent, read from the untyped request body. */
function findInviteToken(context: { body?: { inviteToken?: unknown } } | null) {
  const token = context?.body?.inviteToken

  return typeof token === "string" && token ? token : undefined
}

/** Turns a refused sign-up into a 403 whose message the sign-up page shows. */
async function translateSignUpErrors(check: () => Promise<void>) {
  try {
    await check()
  } catch (error) {
    if (error instanceof SignUpError || error instanceof InviteError) {
      throw new APIError("FORBIDDEN", { message: error.message })
    }

    throw error
  }
}

export function createAuth({
  db,
  secret,
  baseURL,
  signUpMode = "open",
  rateLimitEnabled,
  analytics,
}: AuthOptions) {
  const signUpRule = { db, mode: signUpMode, secret }

  const oauth = createOAuth(baseURL, db)
  const auth = betterAuth({
    plugins: [...oauth.plugins],
    hooks: { before: oauth.before },
    baseURL,
    secret,
    database: prismaAdapter(db, { provider: "postgresql" }),
    // Email verification stays off, so a self-hosted instance needs no email provider.
    emailAndPassword: { enabled: true },
    // `createFetch` replaces `x-forwarded-for` with the client alone, so the limiter needs no
    // trusted proxies of its own.
    rateLimit: { enabled: rateLimitEnabled },
    session: {
      additionalFields: {
        activeWorkspaceId: { type: "string", required: false, input: false },
      },
    },
    // Prisma generates the IDs, so these tables use the same UUIDv7 keys as the rest of the schema.
    // `better-auth` turns its origin check off under `NODE_ENV=test`, so tests would not cover it.
    advanced: {
      database: { generateId: false },
      disableOriginCheck: false,
    },
    databaseHooks: {
      user: {
        create: {
          // Runs for every new account, so no sign-up route can skip the invite rule.
          before: async (_user, context) => {
            await translateSignUpErrors(() =>
              assertSignUpAllowed({ ...signUpRule, inviteToken: findInviteToken(context) }),
            )
          },
          after: async (user, context) => {
            const inviteToken = findInviteToken(context)

            await translateSignUpErrors(() =>
              recordInviteSignUp({ ...signUpRule, inviteToken, userId: user.id }),
            )

            // Only after the invite check, which deletes an account that lost its race.
            const invite = inviteToken !== undefined
            analytics?.track({ event: "signup", userId: user.id, properties: { invite } })
          },
        },
      },
      session: {
        create: {
          // `better-auth` records the client IP on every session, and raw IPs are never stored.
          // Rate limiting still reads the IP from the request, and keeps it in memory only.
          before: async session => ({ data: { ...session, ipAddress: null } }),
        },
      },
    },
  })
  return Object.assign(auth, { oauth })
}

export type Auth = ReturnType<typeof createAuth>

/**
 * Reads the session without refreshing it. A refresh would extend the session row without sending
 * the browser a renewed cookie.
 */
export function findSession(auth: Auth, headers: Headers) {
  return auth.api.getSession({ headers, query: { disableRefresh: true } })
}
