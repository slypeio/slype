import { ORPCError } from "@orpc/server"
import type { WorkspaceGrant } from "@slype/core/api-keys"
import type { Prisma, WorkspaceGrantModel } from "@slype/database/client"
import { uniq } from "@underpin/utils"
import { lockMembership } from "./procedures"

export const credentialFields = { id: true, name: true, createdAt: true } as const
const grantFields = { workspaceId: true, scopes: true, domainId: true } as const
export const personalCredentialFields = {
  ...credentialFields,
  grants: { select: grantFields, orderBy: { workspaceId: "asc" } },
} satisfies Prisma.CredentialSelect

interface GrantInput extends WorkspaceGrant {
  userId: string
  credentialId: string
}

type StoredGrant = Pick<WorkspaceGrantModel, "workspaceId" | "domainId" | "scopes">

async function checkGrant(
  transaction: Prisma.TransactionClient,
  { userId, workspaceId, domainId }: GrantInput,
  needsAdmin: boolean,
) {
  await lockMembership(transaction, workspaceId, userId, needsAdmin ? "admin" : "member")

  if (domainId) {
    const domain = await transaction.domain.findFirst({
      where: { id: domainId, workspaceId, shared: false },
      select: { id: true },
    })

    if (!domain) {
      throw new ORPCError("FORBIDDEN", { message: "That domain is not in this workspace." })
    }
  }
}

/** Lock the admin's membership until commit so removal cannot miss a new grant. */
export async function addWorkspaceGrant(transaction: Prisma.TransactionClient, input: GrantInput) {
  await checkGrant(transaction, input, true)
  const { userId, credentialId, workspaceId, domainId, scopes } = input

  return transaction.workspaceGrant.create({
    data: {
      credential: { connect: { id: credentialId, ownerId: userId } },
      workspace: { connect: { id: workspaceId } },
      domain: domainId ? { connect: { id: domainId } } : undefined,
      scopes: uniq(scopes),
    },
    select: { domainId: true, scopes: true },
  })
}

export async function replaceWorkspaceGrants(
  transaction: Prisma.TransactionClient,
  userId: string,
  credentialId: string,
  current: StoredGrant[],
  grants: WorkspaceGrant[],
) {
  const remaining = new Map(current.map(grant => [grant.workspaceId, grant]))

  for (const grant of grants) {
    const { workspaceId, domainId, scopes } = grant
    const input = { ...grant, userId, credentialId }
    const previous = remaining.get(workspaceId)
    if (!previous) {
      await addWorkspaceGrant(transaction, input)
      continue
    }

    remaining.delete(workspaceId)
    if (
      previous.domainId === domainId &&
      previous.scopes.length === scopes.length &&
      previous.scopes.every((scope, index) => scopes[index] === scope)
    ) {
      continue
    }

    const expands =
      (previous.domainId !== null && previous.domainId !== domainId) ||
      scopes.some(scope => !previous.scopes.includes(scope))
    await checkGrant(transaction, input, expands)
    await transaction.workspaceGrant.update({
      where: { credentialId_workspaceId: { credentialId, workspaceId } },
      data: { domainId, scopes: uniq(scopes) },
    })
  }

  // Removing the last grant deletes the credential, so its replacements must exist first.
  if (remaining.size) {
    await transaction.workspaceGrant.deleteMany({
      where: { credentialId, workspaceId: { in: [...remaining.keys()] } },
    })
  }
}

/** Promotion must not reactivate domain administration on existing keys. */
export async function removeDomainAdministration(
  transaction: Prisma.TransactionClient,
  workspaceId: string,
  ownerId: string,
) {
  await transaction.workspaceGrant.deleteMany({
    where: { workspaceId, credential: { ownerId }, scopes: { equals: ["domains:write"] } },
  })
  await transaction.$executeRaw`
    UPDATE "WorkspaceGrant" g SET scopes = array_remove(g.scopes, 'domains:write')
    FROM "Credential" c
    WHERE g."credentialId" = c.id AND c."ownerId" = ${ownerId}
      AND g."workspaceId" = ${workspaceId} AND 'domains:write' = ANY(g.scopes)`
}
