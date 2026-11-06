import path from "node:path"
import dotenv from "dotenv"
import { defineConfig } from "prisma/config"

// The monorepo root holds `.env`. A variable that is already set wins, so a run can target its
// own database.
dotenv.config({ path: path.resolve(import.meta.dirname, "../../.env"), quiet: true })

function getDatabaseUrl() {
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL
  }

  // `prisma generate` runs on install, where no database exists, and it never connects.
  if (process.argv.includes("generate")) {
    return "postgresql://placeholder"
  }

  throw new Error("DATABASE_URL is not set. Run `cp .env.example .env`, or set the variable.")
}

export default defineConfig({
  schema: path.join("prisma", "schema.prisma"),

  migrations: {
    path: path.join("prisma", "migrations"),
  },

  datasource: {
    url: getDatabaseUrl(),
  },
})
