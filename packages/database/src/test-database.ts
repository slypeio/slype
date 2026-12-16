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

/** Any fixed number works: it only has to match across the processes that share one server. */
const templateLockKey = 7_330_215

/**
 * Names the template database after a hash of the migrations, so a changed migration gets a new
 * template and every worktree on the same migrations shares one.
 */
async function getTemplateName() {
  const hasher = new Bun.CryptoHasher("sha256")
  const glob = new Bun.Glob("prisma/migrations/**/*.sql")
  const paths = (await Array.fromAsync(glob.scan(packageRoot))).toSorted()

  for (const path of paths) {
    hasher.update(path)
    hasher.update(await Bun.file(`${packageRoot}${path}`).arrayBuffer())
  }

  return `slype_template_${hasher.digest("hex").slice(0, 16)}`
}

function getServerUrl() {
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set")
  }

  return env.DATABASE_URL
}

function getDatabaseUrl(name: string) {
  const url = new URL(getServerUrl())
  url.pathname = `/${name}`
  return url.toString()
}

function runPrismaOn(databaseUrl: string, command: string[]) {
  return $`bunx prisma ${command}`.cwd(packageRoot).env(getPrismaEnv(databaseUrl)).quiet()
}

/**
 * Builds the template from the migrations once per migration set. An advisory lock keeps two
 * processes from building it at the same time, and the build runs under a temporary name, so a
 * crashed build never leaves a half-migrated template behind.
 */
async function ensureTemplate(server: SQL) {
  const name = await getTemplateName()
  const connection = await server.reserve()

  try {
    await connection`SELECT pg_advisory_lock(${templateLockKey})`
    const [existing] = await connection`SELECT 1 FROM pg_database WHERE datname = ${name}`

    if (!existing) {
      const building = `${name}_${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`
      await connection.unsafe(`CREATE DATABASE "${building}"`)

      try {
        await runPrismaOn(getDatabaseUrl(building), ["migrate", "deploy"])
      } catch (error) {
        await connection.unsafe(`DROP DATABASE IF EXISTS "${building}" WITH (FORCE)`)
        throw error
      }

      // A template copies only while nothing is connected to it, so it refuses connections.
      await connection.unsafe(`ALTER DATABASE "${building}" RENAME TO "${name}"`)
      await connection.unsafe(
        `ALTER DATABASE "${name}" WITH IS_TEMPLATE true ALLOW_CONNECTIONS false`,
      )
    }
  } finally {
    await connection`SELECT pg_advisory_unlock(${templateLockKey})`
    await connection.release()
  }

  return name
}

interface MigrationFixture {
  before: string
  seed(sql: SQL): Promise<void>
}

/** Run the actual migrations in order, inserting old data just before the migration under test. */
async function migrateWithFixture(databaseUrl: string, fixture: MigrationFixture) {
  const sql = new SQL(databaseUrl, { max: 1 })
  const glob = new Bun.Glob("prisma/migrations/*/migration.sql")
  const paths = (await Array.fromAsync(glob.scan(packageRoot))).toSorted()
  const target = `prisma/migrations/${fixture.before}/migration.sql`

  try {
    if (!paths.includes(target)) {
      throw new Error(`Unknown migration: ${fixture.before}`)
    }

    for (const path of paths) {
      if (path === target) {
        await fixture.seed(sql)
      }

      await sql.unsafe(await Bun.file(`${packageRoot}${path}`).text()).simple()
    }
  } finally {
    await sql.close()
  }
}

/**
 * Creates a database with a random name on the server in `DATABASE_URL`, copied from a template
 * that the migrations built. Each suite gets its own, because every worktree shares one Postgres.
 */
export async function createTestDatabase(fixture?: MigrationFixture) {
  const name = `slype_test_${crypto.randomUUID().replaceAll("-", "")}`
  const databaseUrl = getDatabaseUrl(name)

  // Test files run in parallel workers, and Postgres allows 100 connections by default, so each
  // test database gets a small pool.
  const server = new SQL(getServerUrl(), { max: 1 })

  try {
    const template = fixture ? "template0" : await ensureTemplate(server)
    await server.unsafe(`CREATE DATABASE "${name}" TEMPLATE "${template}"`)
  } catch (error) {
    await server.close()
    throw error
  }

  const db = createClient(databaseUrl, { max: 3 })

  function runPrisma(command: string[]) {
    return runPrismaOn(databaseUrl, command)
  }

  async function drop() {
    await db.$disconnect()
    await server.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
    await server.close()
  }

  if (fixture) {
    try {
      await migrateWithFixture(databaseUrl, fixture)
    } catch (error) {
      await drop()
      throw error
    }
  }

  return { db, runPrisma, drop }
}
