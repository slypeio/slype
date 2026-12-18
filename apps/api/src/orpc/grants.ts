import type { WorkspaceGrant } from "@slype/core/api-keys"
import type { Prisma, WorkspaceGrantModel } from "@slype/database/client"
import { lockMembership } from "./procedures"

export const credentialFields = { id: true, name: true, createdAt: true } as const
const grantFields = { workspaceId: true, access: true } as const
export const personalCredentialFields = {
  ...credentialFields,
  grants: { select: grantFields, orderBy: { workspaceId: "asc" } },
} satisfies Prisma.CredentialSelect

interface GrantInput extends WorkspaceGrant {
  userId: string
  credentialId: string
}

type StoredGrant = Pick<WorkspaceGrantModel, "workspaceId" | "access">

/** Lock the admin's membership until commit so removal cannot miss a new grant. */
export async function addWorkspaceGrant(transaction: Prisma.TransactionClient, input: GrantInput) {
  const { userId, credentialId, workspaceId, access } = input
  await lockMembership(transaction, workspaceId, userId, "admin")

  return transaction.workspaceGrant.create({
    data: {
      credential: { connect: { id: credentialId, ownerId: userId } },
      workspace: { connect: { id: workspaceId } },
      access,
    },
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
    const { workspaceId, access } = grant
    const input = { ...grant, userId, credentialId }
    const previous = remaining.get(workspaceId)
    if (!previous) {
      await addWorkspaceGrant(transaction, input)
      continue
    }

    remaining.delete(workspaceId)
    if (previous.access === access) {
      continue
    }

    await lockMembership(transaction, workspaceId, userId, access === "write" ? "admin" : "member")
    await transaction.workspaceGrant.update({
      where: { credentialId_workspaceId: { credentialId, workspaceId } },
      data: { access },
    })
  }

  // Removing the last grant deletes the credential, so its replacements must exist first.
  if (remaining.size) {
    await transaction.workspaceGrant.deleteMany({
      where: { credentialId, workspaceId: { in: [...remaining.keys()] } },
    })
  }
}
