import { ORPCError, os } from "@orpc/server"
import type { ApiKeyScope } from "@slype/core/api-keys"
import { hasRole } from "@slype/core/members"
import {
  type CredentialModel,
  type MembershipRole,
  Prisma,
  type PrismaClient,
  type WorkspaceModel,
} from "@slype/database/client"
import type { WaitUntil } from "@slype/redirect"
import type { PostgresLinkLookup } from "@slype/redirect/postgres"
import { MINUTE_MS } from "@underpin/utils"
import { z } from "zod"
import { findBearerToken, getKeyPrefix, hashApiKey } from "../lib/api-keys"
import { type Auth, findSession } from "../lib/auth"
import { findOAuthCredential } from "../lib/oauth"
import type { SignUpMode } from "../lib/sign-up"
import type { Analytics } from "../services/analytics/client"
import type { DomainServices } from "../services/domains/verification"
import type { DubFetch } from "../services/importers/dub/client"

export interface Context {
  db: PrismaClient
  auth: Auth
  linkLookup: PostgresLinkLookup
  domains: DomainServices
  dubFetch: DubFetch
  signUpMode?: SignUpMode // Defaults to `open`.
  analytics: Analytics
  waitUntil: WaitUntil
  keepRequestOpen(): void // Lifts the idle limit, for a slow call from an authorized caller.
  headers: Headers
  retry?: { key: string; mcp: boolean; replayed: boolean }
  bearerOnly?: boolean // Set on the REST API, which takes no sessions.
}

type Session = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>

export interface AuthedContext extends Context, Session {}

interface SessionCaller extends Session {
  kind: "session"
}

interface CredentialCaller {
  kind: "credential"
  credential: CredentialModel
  prefix: string | null
  lastUsedAt: Date | null
}

export type Caller = SessionCaller | CredentialCaller

interface CallerContext extends Context {
  caller: Caller
}

interface AccessRule {
  role: MembershipRole // Minimum role for a session or credential owner.
  scope: ApiKeyScope
  deletion?: boolean
  workspaceWide?: boolean // Refuses a key limited to one domain, for a change that crosses domains.
}

/** What a caller may reach once `requireAccess` has passed, however the caller signed in. */
export interface Access {
  workspace: WorkspaceModel
  domainLimit: string | null // Null allows every domain in the workspace.
}

export const publicProcedure = os.$context<Context>()

/** A procedure that answers 401 unless the caller has a valid session. */
export const authedProcedure = publicProcedure.use(async ({ context, next }) => {
  const session = await findSession(context.auth, context.headers)

  if (!session) {
    throw new ORPCError("UNAUTHORIZED", { message: "Sign in to continue." })
  }

  return next({ context: session })
})

/** Reads the caller from the request. A sent API key never falls back to the session. */
async function resolveCaller({ db, auth, headers, bearerOnly }: Context): Promise<Caller> {
  const authorization = headers.get("authorization")

  if (authorization) {
    const key = findBearerToken(authorization)
    if (key?.includes(".")) {
      const credential = await findOAuthCredential(db, auth, key)
      if (!credential) {
        throw new ORPCError("UNAUTHORIZED", { message: "Connect to Slype again." })
      }
      return { kind: "credential", credential, lastUsedAt: null, prefix: null }
    }

    const apiKey =
      key &&
      (await db.apiKey.findUnique({
        where: { hashedKey: hashApiKey(key) },
        select: { credential: true, lastUsedAt: true },
      }))

    if (!apiKey) {
      throw new ORPCError("UNAUTHORIZED", { message: "That API key is not valid." })
    }

    return { kind: "credential", ...apiKey, prefix: getKeyPrefix(key) }
  }

  if (bearerOnly) {
    throw new ORPCError("UNAUTHORIZED", {
      message: "Send an API key or OAuth token in the Authorization header.",
    })
  }

  const session = await findSession(auth, headers)

  if (!session) {
    throw new ORPCError("UNAUTHORIZED", { message: "Sign in or send an API key to continue." })
  }

  return { kind: "session", ...session }
}

/** Analytics credits the workspace owner when a legacy key has no recorded creator. */
export function getCallerIdentity(caller: Caller) {
  return caller.kind === "credential"
    ? { userId: caller.credential.ownerId, source: "api" as const }
    : { userId: caller.user.id, source: "dashboard" as const }
}

function recordKeyUse(
  { db, waitUntil }: Context,
  { credential, lastUsedAt, prefix }: CredentialCaller,
) {
  const now = new Date()
  if (lastUsedAt && now.getTime() - lastUsedAt.getTime() < MINUTE_MS) {
    return
  }

  // Concurrent calls can read the same timestamp. Only the first needs to write.
  waitUntil(
    db.apiKey
      .updateMany({
        where: { id: credential.id, lastUsedAt },
        data: { lastUsedAt: now, prefix },
      })
      .catch(() => console.warn("Could not record API key activity.")),
  )
}

/** A procedure that answers 401 unless the caller has a valid session or bearer token. */
export const accessProcedure = publicProcedure.use(async ({ context, next }) => {
  const caller = await resolveCaller(context)
  const result = await next({ context: { caller } })

  if (caller.kind === "credential" && caller.prefix) {
    recordKeyUse(context, caller)
  }

  return result
})

/** The input every workspace procedure starts from. Extend it for procedures that take more. */
export const workspaceInput = z.object({
  workspaceId: z.uuid().describe("Workspace ID returned by listWorkspaces."),
})

async function getMembership(
  db: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
  minimumRole: MembershipRole,
) {
  const membership = await db.membership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    include: { workspace: true },
  })

  if (!membership) {
    throw new ORPCError("FORBIDDEN", { message: "You do not have access to this workspace." })
  }

  if (!hasRole(membership.role, minimumRole)) {
    throw new ORPCError("FORBIDDEN", { message: `This action needs the ${minimumRole} role.` })
  }

  return membership
}

/** A credential never inherits access to its owner's other workspaces. */
export async function getCredentialAccess(
  db: Prisma.TransactionClient,
  { id: credentialId, ownerId, legacyWorkspaceId, oauthClientId }: CredentialModel,
  workspaceId: string,
  { role, scope, workspaceWide, deletion }: AccessRule,
): Promise<Access> {
  if (oauthClientId && (deletion || scope === "domains:write")) {
    throw new ORPCError("FORBIDDEN", { message: "Connected apps cannot perform this action." })
  }
  const grant = await db.workspaceGrant.findUnique({
    where: {
      credentialId_workspaceId: { credentialId, workspaceId },
      OR: [{ domainId: null }, { domain: { workspaceId, shared: false } }],
    },
  })

  if (!grant || (ownerId === null && legacyWorkspaceId !== workspaceId)) {
    throw new ORPCError("FORBIDDEN", { message: "You do not have access to this workspace." })
  }

  if ((ownerId === null && role !== "member") || !grant.scopes.includes(scope)) {
    throw new ORPCError("FORBIDDEN", { message: `This action needs the ${scope} scope.` })
  }

  if (workspaceWide && grant.domainId) {
    throw new ORPCError("FORBIDDEN", { message: "Access is limited to one domain." })
  }

  const workspace =
    ownerId === null
      ? await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } })
      : (await getMembership(db, workspaceId, ownerId, role)).workspace

  return { workspace, domainLimit: grant.domainId }
}

/**
 * Loads the workspace named in the input and answers 403 unless the caller holds `minimumRole` or
 * higher. A workspace that does not exist gets the same 403, so an ID reveals nothing to a stranger.
 * Use it after `.input()`, on a session-only procedure that reads or writes workspace data.
 */
export function requireRole(minimumRole: MembershipRole) {
  return os
    .$context<AuthedContext>()
    .middleware(async ({ context, next }, input: z.infer<typeof workspaceInput>) => {
      const { workspace, role } = await getMembership(
        context.db,
        input.workspaceId,
        context.user.id,
        minimumRole,
      )

      return next({ context: { workspace, role } })
    })
}

/** An account credential needs both its owner's current role and a grant for the requested scope. */
export function requireAccess(rule: AccessRule) {
  return os
    .$context<CallerContext>()
    .middleware(async ({ context, next }, input: z.infer<typeof workspaceInput>) => {
      const { caller, db } = context

      if (caller.kind === "credential") {
        return next({
          context: await getCredentialAccess(db, caller.credential, input.workspaceId, rule),
        })
      }

      const { workspace } = await getMembership(db, input.workspaceId, caller.user.id, rule.role)

      return next({ context: { workspace, domainLimit: null } satisfies Access })
    })
}

/** Answers 403 when a key limited to one domain reaches for another. */
export function requireDomainAccess({ domainLimit }: Access, domainId: string) {
  if (domainLimit && domainLimit !== domainId) {
    throw new ORPCError("FORBIDDEN", { message: "Access is limited to another domain." })
  }
}

/**
 * Holds the workspace until the transaction ends, so changes to its members run one at a time. Two
 * owners who demote each other at once would otherwise both see a second owner. The lock leaves
 * foreign key checks alone, so it never blocks a link or tag write. A deleted workspace answers 404.
 */
export async function lockWorkspace(transaction: Prisma.TransactionClient, workspaceId: string) {
  const rows = await transaction.$queryRaw<unknown[]>`
    SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR NO KEY UPDATE`

  if (rows.length === 0) {
    throw new ORPCError("NOT_FOUND", { message: "That workspace no longer exists." })
  }
}

/**
 * Answers 403 unless the user still holds `minimumRole`, and holds their membership until the
 * transaction ends, so a removal waits for this write and then sees it.
 */
export async function lockMembership(
  transaction: Prisma.TransactionClient,
  workspaceId: string,
  userId: string,
  minimumRole: MembershipRole,
) {
  const [membership] = await transaction.$queryRaw<{ role: MembershipRole }[]>`
    SELECT "role" FROM "Membership"
    WHERE "workspaceId" = ${workspaceId} AND "userId" = ${userId} FOR SHARE`

  if (!membership || !hasRole(membership.role, minimumRole)) {
    throw new ORPCError("FORBIDDEN", { message: `This action needs the ${minimumRole} role.` })
  }
}

export function isUniqueConflict(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

export function isForeignKeyConflict(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003"
}

/** Runs a write, and answers 409 with `message` when it breaks a unique constraint. */
export async function withConflictMessage<T>(message: string, write: () => Promise<T>) {
  try {
    return await write()
  } catch (error) {
    if (isUniqueConflict(error)) {
      throw new ORPCError("CONFLICT", { message })
    }

    throw error
  }
}
