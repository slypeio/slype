import { createHash } from "node:crypto"
import { ORPCError } from "@orpc/server"
import type { Prisma } from "@slype/database/client"
import { DAY_MS } from "@underpin/utils"
import type { z } from "zod"
import type { Access, Caller, Context } from "./procedures"

interface CreateContext extends Access, Context {
  caller: Caller
}

function digest(text: string) {
  return createHash("sha256").update(text).digest("hex")
}

function restore<T>(response: string, schema: z.ZodType<T>) {
  try {
    return schema.parse(
      JSON.parse(response, (field, value) =>
        field === "createdAt" || field === "updatedAt" ? new Date(value) : value,
      ),
    )
  } catch {
    // Parse errors may include a fragment of the saved response.
    throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Could not read the saved response." })
  }
}

/** Call after workspace and domain authorization. The write and its response commit together. */
export async function createOnce<T extends { id: string }>(
  { db, caller, workspace, retry }: CreateContext,
  resource: "links" | "tags",
  input: object,
  schema: z.ZodType<T>,
  write: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!retry || caller.kind !== "credential") {
    return resource === "tags" ? write(db) : db.$transaction(write)
  }

  if (!retry.key || retry.key.length > 255) {
    throw new ORPCError("BAD_REQUEST", { message: "Use 1 to 255 characters for Idempotency-Key." })
  }

  const workspaceId = workspace.id
  const identity = { credentialId: caller.credential.id, workspaceId, keyHash: digest(retry.key) }
  // Both schemas parse flat objects. Sort their fields and preserve the order of array values.
  const body = JSON.stringify(input, Object.keys(input).sort())
  const requestHash = digest(`POST /api/v1/workspaces/${workspaceId}/${resource}\n${body}`)

  return db.$transaction(async transaction => {
    // Lock even the first request, when there is no receipt row to lock yet.
    await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(identity)}, 0))`
    const previous = await transaction.createReceipt.findUnique({
      where: { credentialId_workspaceId_keyHash: identity },
    })

    if (previous && previous.expiresAt.getTime() > Date.now()) {
      if (previous.requestHash !== requestHash) {
        throw new ORPCError("CONFLICT", {
          message: "This Idempotency-Key was used for a different request.",
        })
      }

      const where = { id: previous.rowId, workspaceId }
      const exists =
        resource === "links"
          ? await transaction.link.count({ where })
          : await transaction.tag.count({ where })
      if (exists) {
        // Restore dates for the procedure's output schema without reading later edits.
        const result = restore(previous.response, schema)
        retry.replayed = true
        return result
      }
      if (!retry.mcp) {
        throw new ORPCError("CONFLICT", {
          message: "The original item was deleted. Use a new Idempotency-Key.",
        })
      }
    }

    if (previous) {
      await transaction.createReceipt.deleteMany({ where: { ...identity, rowId: previous.rowId } })
    }

    const result = schema.parse(await write(transaction))
    try {
      await transaction.createReceipt.create({
        data: {
          ...identity,
          requestHash,
          rowId: result.id,
          response: JSON.stringify(result),
          expiresAt: new Date(Date.now() + DAY_MS),
        },
      })
    } catch {
      // A database error can include the full write, including private notes.
      throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Could not save the response." })
    }
    return result
  })
}
