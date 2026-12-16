import { createHash } from "node:crypto"
import { ORPCError } from "@orpc/server"
import type { CreateReceiptModel, Prisma } from "@slype/database/client"
import { runOnce } from "@underpin/idempotency"
import { parseIdempotencyKey, requestFingerprint } from "@underpin/idempotency/http"
import { lockPostgres } from "@underpin/idempotency/postgres"
import { DAY_MS } from "@underpin/utils"
import type { z } from "zod"
import {
  type Access,
  type Caller,
  type Context,
  getCredentialAccess,
  isForeignKeyConflict,
  isUniqueConflict,
  requireDomainAccess,
} from "./procedures"

interface CreateContext extends Access, Context {
  caller: Caller
}

interface CreatedItem {
  id: string
  workspaceId: string
}

function restore<T extends CreatedItem>(receipt: CreateReceiptModel, schema: z.ZodType<T>) {
  const result = schema.parse(
    JSON.parse(receipt.response, (field, value) =>
      (field === "createdAt" || field === "updatedAt") && typeof value === "string"
        ? new Date(value)
        : value,
    ),
  )
  if (result.id !== receipt.rowId || result.workspaceId !== receipt.workspaceId) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Could not read the saved response." })
  }
  return result
}

/** Call after workspace and domain authorization. The write and its response commit together. */
export async function createOnce<T extends CreatedItem>(
  { db, caller, workspace, retry }: CreateContext,
  resource: "links" | "tags",
  input: Record<string, unknown>,
  schema: z.ZodType<T>,
  write: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!retry || caller.kind !== "credential") {
    return resource === "tags" ? write(db) : db.$transaction(write)
  }

  const key = parseIdempotencyKey(retry.key)
  if (key.kind !== "valid") {
    throw new ORPCError("BAD_REQUEST", { message: "Use 1 to 255 characters for Idempotency-Key." })
  }

  const workspaceId = workspace.id
  const keyHash = createHash("sha256").update(key.key).digest("hex")
  // Older servers lock this exact JSON string, including the field order.
  const identity = { credentialId: caller.credential.id, workspaceId, keyHash }
  // Both schemas parse flat objects. Sort their fields and preserve the order of array values.
  const body = JSON.stringify(input, Object.keys(input).sort())
  const requestHash = requestFingerprint(
    "POST",
    `/api/v1/workspaces/${workspaceId}/${resource}`,
    body,
  )

  const outcome = await runOnce<Prisma.TransactionClient, CreateReceiptModel, T>({
    async transaction(run) {
      try {
        return await db.$transaction(run, { isolationLevel: "ReadCommitted" })
      } catch (error) {
        // The routers handle slug collisions, duplicate tags and stale link references.
        if (
          error instanceof ORPCError ||
          isUniqueConflict(error) ||
          (resource === "links" && isForeignKeyConflict(error))
        ) {
          throw error
        }
        // Both parse errors and deferred database errors can quote the saved response.
        throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Could not complete the request." })
      }
    },
    lock: tx => lockPostgres(tx.$queryRaw.bind(tx), JSON.stringify(identity), "wait"),
    async find(tx) {
      // A grant can change while this request waits for the previous writer.
      const access = await getCredentialAccess(tx, caller.credential, workspaceId, {
        role: "member",
        scope: `${resource}:write`,
      })
      if (typeof input.domainId === "string") {
        requireDomainAccess(access, input.domainId)
      }
      return tx.createReceipt.findUnique({
        where: { credentialId_workspaceId_keyHash: identity },
      })
    },
    expired: receipt => receipt.expiresAt.getTime() <= Date.now(),
    matches: receipt => receipt.requestHash === requestHash,
    async replay(tx, previous) {
      const value = restore(previous, schema)
      const where = { id: previous.rowId, workspaceId }
      const exists =
        resource === "links" ? await tx.link.count({ where }) : await tx.tag.count({ where })
      if (exists) {
        return { kind: "replayed", value }
      }
      if (retry.mcp) {
        return { kind: "replace" }
      }
      throw new ORPCError("CONFLICT", {
        message: "The original item was deleted. Use a new Idempotency-Key.",
      })
    },
    async write(tx) {
      return schema.parse(await write(tx))
    },
    async save(tx, result, previous) {
      try {
        if (previous) {
          // A purge may have removed the receipt. A newer receipt must make the insert fail.
          await tx.createReceipt.deleteMany({ where: { ...identity, rowId: previous.rowId } })
        }
        await tx.createReceipt.create({
          data: {
            ...identity,
            requestHash,
            rowId: result.id,
            response: JSON.stringify(result),
            expiresAt: new Date(Date.now() + DAY_MS),
          },
        })
      } catch {
        // A receipt conflict must never trigger a second attempt with a new slug.
        throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Could not save the response." })
      }
    },
  })

  if (outcome.kind === "conflict") {
    throw new ORPCError("CONFLICT", {
      message: "This Idempotency-Key was used for a different request.",
    })
  }
  if (outcome.kind === "busy") {
    throw new ORPCError("SERVICE_UNAVAILABLE", { message: "Retry the request with the same key." })
  }
  retry.replayed = outcome.kind === "replayed"
  return outcome.value
}
