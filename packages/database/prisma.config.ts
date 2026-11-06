import path from "node:path"
import dotenv from "dotenv"
import { defineConfig } from "prisma/config"

// The monorepo root holds `.env`. A variable that is already set wins, so a run can target its
// own database.
dotenv.config({ path: path.resolve(import.meta.dirname, "../../.env"), quiet: true })

export default defineConfig({
  schema: path.join("prisma", "schema.prisma"),

  migrations: {
    path: path.join("prisma", "migrations"),
  },

  datasource: {
    // `prisma generate` runs on install, where no database exists, so it gets a placeholder.
    url: process.env.DATABASE_URL ?? "postgresql://placeholder",
  },
})
