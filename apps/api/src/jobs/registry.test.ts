import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test"
import { skipWithoutPostgres } from "@slype/database/test-database"
import { SQL } from "bun"
import { createJobRunner, type ScheduledJob, type ScheduledJobs } from "../lib/job-runner"
import type { KvStore } from "../services/cloudflare/kv"
import { caddyDomainSetup } from "../services/domains/caddy-setup"
import { createFakeDomainSetup } from "../services/domains/test-domain-setup"
import { createTestApp } from "../test-app"
import { createJobs } from "./registry"

const RUN_FOR_MS = 5000

// A KV namespace that stores nothing, so the sync and the reconcile always succeed.
const emptyKv: KvStore = {
  putMany: async () => {},
  deleteMany: async () => {},
  listKeys: async () => [],
}

interface RunCount {
  runs: number
  active: number
  maxActive: number
}

/** Runs every job each second instead of on its own schedule, and counts the runs. */
function countRuns(jobs: ScheduledJobs) {
  const counts = new Map<string, RunCount>()
  const counted: Record<string, ScheduledJob> = {}

  for (const [name, job] of Object.entries(jobs)) {
    if (!job) {
      continue
    }

    const count = { runs: 0, active: 0, maxActive: 0 }

    counts.set(name, count)
    counted[name] = {
      ...job,
      cron: "* * * * * *",
      async run() {
        count.runs += 1
        count.active += 1
        count.maxActive = Math.max(count.maxActive, count.active)

        try {
          await job.run()
          // Long enough that a second instance would overlap if it took the same tick.
          await Bun.sleep(300)
        } finally {
          count.active -= 1
        }
      },
    }
  }

  return { counts, counted }
}

describe.skipIf(skipWithoutPostgres)("the job runner", () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let warn: ReturnType<typeof spyOn>

  beforeAll(async () => {
    warn = spyOn(console, "warn").mockImplementation(() => {})
    testApp = await createTestApp({
      kvDomainSync: true,
      domainSetup: createFakeDomainSetup().setup,
    })
  }, 60_000)

  afterAll(async () => {
    warn?.mockRestore()
    await testApp?.drop()
  })

  function startRunner(jobs: ScheduledJobs) {
    const runner = createJobRunner({
      connectionString: testApp.databaseUrl,
      jobs,
      cronMonitorIntervalSeconds: 1,
    })

    return { runner, started: runner.start() }
  }

  async function findScheduledNames() {
    const sql = new SQL(testApp.databaseUrl)

    try {
      const rows: { name: string }[] = await sql`SELECT name FROM pgboss.schedule ORDER BY name`
      return rows.map(({ name }) => name)
    } finally {
      await sql.close()
    }
  }

  it("should run each job once per interval with two instances on one database", async () => {
    const jobs = createJobs({ db: testApp.db, domains: testApp.domains, kv: emptyKv })
    const { counts, counted } = countRuns(jobs)
    const first = startRunner(counted)
    const second = startRunner(counted)

    const startedAt = Date.now()

    try {
      await Promise.all([first.started, second.started])
      await Bun.sleep(RUN_FOR_MS)
    } finally {
      await Promise.all([first.runner.stop(1000), second.runner.stop(1000)])
    }

    const seconds = Math.ceil((Date.now() - startedAt) / 1000)

    expect([...counts.keys()].sort()).toEqual([
      "domain-checks",
      "hostname-cleanup",
      "kv-sync",
      "outbox-purge",
    ])

    for (const [name, { runs, maxActive }] of counts) {
      // One run a second at most, plus the one each start queues, which the other start shares.
      const limit = seconds + (counted[name]?.runAtStart ? 1 : 0)

      expect({ name, maxActive }).toEqual({ name, maxActive: 1 })
      expect(runs).toBeGreaterThanOrEqual(2)
      expect(runs).toBeLessThanOrEqual(limit)
    }
  }, 30_000)

  it("should remove the schedule of a job whose feature is off", async () => {
    const on = startRunner(createJobs({ db: testApp.db, domains: testApp.domains, kv: emptyKv }))

    await on.started.finally(() => on.runner.stop(1000))
    const scheduledWithKv = await findScheduledNames()

    const off = startRunner(
      createJobs({ db: testApp.db, domains: { ...testApp.domains, setup: caddyDomainSetup } }),
    )

    await off.started.finally(() => off.runner.stop(1000))

    expect(scheduledWithKv).toContain("kv-sync")
    expect(await findScheduledNames()).toEqual(["domain-checks", "outbox-purge"])
  }, 30_000)
})
