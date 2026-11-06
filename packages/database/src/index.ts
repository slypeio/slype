import { createClient } from "./client"
import { DATABASE_URL } from "./env"

export * from "./client"

if (!DATABASE_URL) {
  throw new Error("DATABASE_URL is not set")
}

export const db = createClient(DATABASE_URL)
