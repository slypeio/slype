import { ORPCError } from "@orpc/server"
import type { ApiKeyScope } from "@slype/core/api-keys"
import type { Prisma } from "@slype/database/client"
import { uniq } from "@underpin/utils"
import { lockMembership } from "./procedures"

interface GrantInput {
  userId: string
  credentialId: string
  workspaceId: string
  domainId?: string
  scopes: ApiKeyScope[]
}

/** Lock the admin's membership until commit so removal cannot miss a new grant. */
export async function addWorkspaceGrant(
  transaction: Prisma.TransactionClient,
  { userId, credentialId, workspaceId, domainId, scopes }: GrantInput,
) {
  await lockMembership(transaction, workspaceId, userId, "admin")

  if (domainId) {
    const domain = await transaction.domain.findFirst({
      where: { id: domainId, workspaceId },
      select: { id: true },
    })

    if (!domain) {
      throw new ORPCError("FORBIDDEN", { message: "That domain is not in this workspace." })
    }
  }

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
