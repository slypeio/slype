import { createClient } from "./client"
import { env } from "./env"

export * from "./client"

if (!env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set. Point it at the Postgres database the app uses.")
}

/** The app's database, for a client of its own such as the job runner. */
export const databaseUrl = env.DATABASE_URL

export const db = createClient(databaseUrl)
