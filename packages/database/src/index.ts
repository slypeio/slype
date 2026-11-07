import { createClient } from "./client"
import { env } from "./env"

export * from "./client"

if (!env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set. Point it at the Postgres database the app uses.")
}

export const db = createClient(env.DATABASE_URL)
