import type { Prisma } from "@slype/database/client"
import type { z } from "zod"

/**
 * What one job remembers between runs, kept in `JobState`. The next run can happen on any instance,
 * or after a restart, so memory would forget it. A missing row, or one that no longer fits
 * `schema`, reads as `initial`.
 */
export function createJobState<T extends Prisma.InputJsonObject>(
  db: Prisma.TransactionClient,
  name: string,
  schema: z.ZodType<T>,
  initial: T,
) {
  return {
    async get(): Promise<T> {
      const row = await db.jobState.findUnique({ where: { name } })
      const parsed = schema.safeParse(row?.data)

      return parsed.success ? parsed.data : initial
    },
    async set(data: T) {
      await db.jobState.upsert({ where: { name }, create: { name, data }, update: { data } })
    },
  }
}

export type JobState<T extends Prisma.InputJsonObject> = ReturnType<typeof createJobState<T>>
