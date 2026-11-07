import { createEnv } from "@t3-oss/env-core"
import { z } from "zod"

export const env = createEnv({
  server: {
    // `db` refuses to start without it. The test helper only skips, so it stays optional here.
    DATABASE_URL: z.string().optional(),
    // Set by every CI runner. Its value varies by vendor, so only its presence counts.
    CI: z.string().optional(),
  },
  runtimeEnv: process.env,
  // Compose passes an unset variable as an empty string, which counts as unset.
  emptyStringAsUndefined: true,
})

/** The environment for a Prisma command that targets `databaseUrl`. */
export function getPrismaEnv(databaseUrl: string) {
  return { ...process.env, DATABASE_URL: databaseUrl }
}
