import { HOUR_MS } from "@underpin/utils"
import { PgBoss, type Queue } from "pg-boss"

export interface ScheduledJob {
  /** A cron expression in UTC. One with six fields starts with seconds, so it can run every few seconds. */
  cron: string
  run: () => Promise<unknown>
  /** Also queues a run when an instance starts, so the first one need not wait for the schedule. */
  runAtStart?: boolean
  /** Runs on each instance as it starts, before its first run is queued. */
  onStart?: () => Promise<void>
  /**
   * Retries a failed run, doubling the wait from `delaySeconds` up to `maxDelaySeconds`. While a
   * retry waits, the schedule queues nothing. Without it, a failed run waits for the next one.
   */
  retry?: { limit: number; delaySeconds: number; maxDelaySeconds: number }
}

/** Every job by name. An undefined job is off, and the runner removes its schedule. */
export type ScheduledJobs = Record<string, ScheduledJob | undefined>

interface JobRunnerOptions {
  connectionString: string
  jobs: ScheduledJobs
  /** The Postgres schema of pg-boss's own tables, which it creates and migrates at start. */
  schema?: string
  /** How often an instance claims the schedules. Tests shorten it so a run starts within a second. */
  cronMonitorIntervalSeconds?: number
}

// Its own pool, apart from Prisma's, so a burst of requests cannot stall the jobs or their heartbeats.
const POOL_SIZE = 3

// A crashed instance holds its job for about this long before another instance may run it.
const HEARTBEAT_SECONDS = 10

// Finished jobs, and queued jobs that no worker took, are deleted after this, so no table grows.
const KEEP_SECONDS = HOUR_MS / 1000

const START_ATTEMPTS = 5

/**
 * Runs scheduled jobs on pg-boss, in the app's own Postgres. Each job has an `exclusive` queue, so at
 * most one run is queued or active across every instance, and a run that outlasts its interval makes
 * the next one skip. The schedule itself is claimed by one instance at a time.
 */
export function createJobRunner({
  connectionString,
  jobs,
  schema = "pgboss",
  cronMonitorIntervalSeconds,
}: JobRunnerOptions) {
  const boss = new PgBoss({
    connectionString,
    schema,
    max: POOL_SIZE,
    application_name: "slype-jobs",
    openTelemetry: { enabled: false },
    ...(cronMonitorIntervalSeconds && { cronMonitorIntervalSeconds }),
  })

  // An EventEmitter with no `error` listener throws out of the process.
  boss.on("error", error => console.error("The job runner hit an error", error))

  async function startJob(name: string, job: ScheduledJob) {
    const options = {
      retryLimit: 0,
      ...(job.retry && {
        retryLimit: job.retry.limit,
        retryDelay: job.retry.delaySeconds,
        retryBackoff: true,
        retryDelayMax: job.retry.maxDelaySeconds,
      }),
      expireInSeconds: HOUR_MS / 1000,
      heartbeatSeconds: HEARTBEAT_SECONDS,
      deleteAfterSeconds: KEEP_SECONDS,
      retentionSeconds: KEEP_SECONDS,
    } satisfies Omit<Queue, "name" | "policy">

    const precision = job.cron.trim().split(/\s+/).length === 6 ? "second" : "minute"
    // A job that runs every few seconds is looked for every second, so a run starts soon after its tick.
    const pollingIntervalSeconds = precision === "second" ? 1 : 2

    // `createQueue` leaves an existing queue alone, so a changed option needs the update too.
    await boss.createQueue(name, { ...options, policy: "exclusive" })
    await boss.updateQueue(name, options)
    await boss.work(name, { batchSize: 1, pollingIntervalSeconds }, async () => {
      try {
        await job.run()
      } catch (error) {
        console.error(`The ${name} job failed`, error)
        throw error
      }
    })

    await boss.schedule(name, job.cron, {}, { tz: "UTC", precision })
    await job.onStart?.()

    if (job.runAtStart) {
      // Another instance's run may hold the queue already, and then this queues nothing.
      await boss.send(name, {})
    }
  }

  return {
    async start() {
      await boss.start({ attempts: START_ATTEMPTS })

      for (const [name, job] of Object.entries(jobs)) {
        if (job) {
          await startJob(name, job)
        } else {
          await boss.unschedule(name)
        }
      }
    },

    /** Stops taking jobs and waits up to `timeoutMs` for running ones, which then fail and retry. */
    async stop(timeoutMs: number) {
      await boss.stop({ graceful: true, timeout: timeoutMs })
    },
  }
}
