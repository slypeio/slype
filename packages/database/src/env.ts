export const CI = process.env.CI
export const DATABASE_URL = process.env.DATABASE_URL

/** The environment for a Prisma command that targets `databaseUrl`. */
export function getPrismaEnv(databaseUrl: string) {
  return { ...process.env, DATABASE_URL: databaseUrl }
}
