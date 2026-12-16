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
import type { PostgresLinkLookup } from "@slype/redirect/postgres"
import { z } from "zod"
import { hashApiKey } from "../lib/api-keys"
import { type Auth, findSession } from "../lib/auth"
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
  keepRequestOpen(): void // Lifts the idle limit, for a slow call from an authorized caller.
  headers: Headers
  apiKeyOnly?: boolean // Set on the REST API, which takes no sessions.
}

type Session = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>

interface AuthedContext extends Context, Session {}

interface SessionCaller extends Session {
  kind: "session"
}

interface CredentialCaller {
  kind: "credential"
  credential: CredentialModel
}

type Caller = SessionCaller | CredentialCaller

interface CallerContext extends Context {
  caller: Caller
}

interface AccessRule {
  role: MembershipRole // Minimum role for a session or credential owner.
  scope: ApiKeyScope // What an API key needs.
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
async function resolveCaller({ db, auth, headers, apiKeyOnly }: Context): Promise<Caller> {
  const authorization = headers.get("authorization")

  if (authorization) {
    const key = authorization.match(/^Bearer (\S+)$/i)?.[1]
    const apiKey =
      key &&
      (await db.apiKey.findUnique({
        where: { hashedKey: hashApiKey(key) },
        select: { credential: true },
      }))

    if (!apiKey) {
      throw new ORPCError("UNAUTHORIZED", { message: "That API key is not valid." })
    }

    return { kind: "credential", credential: apiKey.credential }
  }

  if (apiKeyOnly) {
    throw new ORPCError("UNAUTHORIZED", {
      message: "Send an API key in the Authorization header.",
    })
  }

  const session = await findSession(auth, headers)

  if (!session) {
    throw new ORPCError("UNAUTHORIZED", { message: "Sign in or send an API key to continue." })
  }

  return { kind: "session", ...session }
}

/**
 * Who an analytics event belongs to. A key's event goes to the member who created it, or to the
 * workspace owner for an older key that names no creator.
 */
export function getCallerIdentity(caller: Caller) {
  return caller.kind === "credential"
    ? { userId: caller.credential.ownerId, source: "api" as const }
    : { userId: caller.user.id, source: "dashboard" as const }
}

/** A procedure that answers 401 unless the caller has a valid session or API key. */
export const accessProcedure = publicProcedure.use(async ({ context, next }) => {
  return next({ context: { caller: await resolveCaller(context) } })
})

/** The input every workspace procedure starts from. Extend it for procedures that take more. */
export const workspaceInput = z.object({ workspaceId: z.uuid() })

async function getMembership(
  db: PrismaClient,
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

/** Resolve only the requested workspace. A credential never inherits its owner's other memberships. */
async function getCredentialAccess(
  db: PrismaClient,
  { id: credentialId, ownerId, legacyWorkspaceId }: CredentialModel,
  workspaceId: string,
  { role, scope, workspaceWide }: AccessRule,
): Promise<Access> {
  const grant = await db.workspaceGrant.findUnique({
    where: { credentialId_workspaceId: { credentialId, workspaceId } },
  })

  if (!grant || (ownerId === null && legacyWorkspaceId !== workspaceId)) {
    throw new ORPCError("FORBIDDEN", { message: "You do not have access to this workspace." })
  }

  if (!grant.scopes.includes(scope)) {
    throw new ORPCError("FORBIDDEN", { message: `This action needs the ${scope} scope.` })
  }

  if (workspaceWide && grant.domainId) {
    throw new ORPCError("FORBIDDEN", { message: "This API key is limited to one domain." })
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

/**
 * The same check as `requireRole` for a procedure that also takes API keys, so it follows
 * `accessProcedure`. A personal key needs the role and the granted scope. Both come out as
 * one `Access`, so a handler never asks which kind of caller it has.
 */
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
    throw new ORPCError("FORBIDDEN", { message: "This API key is limited to another domain." })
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
