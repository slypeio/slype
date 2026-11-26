import { $, SQL } from "bun"
import { createClient } from "./client"
import { env, getPrismaEnv } from "./env"

const packageRoot = new URL("..", import.meta.url).pathname

async function isPostgresReachable() {
  if (!env.DATABASE_URL) {
    return false
  }

  const server = new SQL(env.DATABASE_URL, { connectionTimeout: 2 })

  try {
    await server`SELECT 1`
    return true
  } catch {
    return false
  } finally {
    await server.close()
  }
}

const reachable = await isPostgresReachable()

// A skipped suite looks like a pass, so CI treats a missing Postgres as a failure.
if (!reachable && env.CI) {
  throw new Error("Postgres is unreachable. CI must run these tests, so start its service.")
}

if (!reachable) {
  console.warn(
    "Skipping the database tests: DATABASE_URL is unset or Postgres is down. Run `cp .env.example .env` and `docker compose up -d`.",
  )
}

/** Passed to `describe.skipIf`, so `bun test` stays green on a machine with no Postgres. */
export const skipWithoutPostgres = !reachable

/**
 * Creates a database with a random name on the server in `DATABASE_URL` and builds it from the
 * migrations. Each suite gets its own, because every worktree shares one Postgres.
 */
export async function createTestDatabase() {
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set")
  }

  const name = `slype_test_${crypto.randomUUID().replaceAll("-", "")}`
  const url = new URL(env.DATABASE_URL)
  url.pathname = `/${name}`
  const databaseUrl = url.toString()

  const server = new SQL(env.DATABASE_URL)
  await server.unsafe(`CREATE DATABASE "${name}"`)

  const db = createClient(databaseUrl)

  function runPrisma(command: string[]) {
    return $`bunx prisma ${command}`.cwd(packageRoot).env(getPrismaEnv(databaseUrl)).quiet()
  }

  async function drop() {
    await db.$disconnect()
    await server.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
    await server.close()
  }

  try {
    await runPrisma(["migrate", "deploy"])
  } catch (error) {
    await drop()
    throw error
  }

  return { db, url: databaseUrl, runPrisma, drop }
}
