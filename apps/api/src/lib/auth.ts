import type { PrismaClient } from "@slype/database/client"
import { betterAuth } from "better-auth"
import { prismaAdapter } from "better-auth/adapters/prisma"

interface AuthOptions {
  db: PrismaClient
  secret: string
  baseURL: string
  trustedProxies?: string[]
  rateLimitEnabled?: boolean // Defaults to on only under `NODE_ENV=production`.
}

export function createAuth({ db, secret, baseURL, trustedProxies, rateLimitEnabled }: AuthOptions) {
  return betterAuth({
    baseURL,
    secret,
    database: prismaAdapter(db, { provider: "postgresql" }),
    // Email verification stays off, so a self-hosted instance needs no email provider.
    emailAndPassword: { enabled: true },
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
      ipAddress: { trustedProxies },
    },
    databaseHooks: {
      session: {
        create: {
          // `better-auth` records the client IP on every session, and raw IPs are never stored.
          // Rate limiting still reads the IP from the request, and keeps it in memory only.
          before: async session => ({ data: { ...session, ipAddress: null } }),
        },
      },
    },
  })
}

export type Auth = ReturnType<typeof createAuth>

/**
 * Reads the session without refreshing it. A refresh would extend the session row without sending
 * the browser a renewed cookie.
 */
export function findSession(auth: Auth, headers: Headers) {
  return auth.api.getSession({ headers, query: { disableRefresh: true } })
}
