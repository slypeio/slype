import type { Prisma } from "@slype/database/client"
import type { ScheduledJobs } from "../lib/job-runner"
import type { Analytics } from "../services/analytics/client"
import type { KvStore } from "../services/cloudflare/kv"
import { caddyDomainSetup } from "../services/domains/caddy-setup"
import type { DomainServices } from "../services/domains/verification"
import { createDomainChecker } from "./domain-checker"
import { createKvSync } from "./kv-sync"
import { purgeOutbox } from "./outbox-purge"
import { createSetupReconciler } from "./setup-reconciler"
import { createUpdateCheck } from "./update-check"

interface JobsOptions {
  db: Prisma.TransactionClient
  domains: DomainServices
  analytics?: Pick<Analytics, "track">
  /** The Worker's KV namespace. Without it, the KV sync is off. */
  kv?: KvStore
  /** The running release. Without it, the update check is off. */
  version?: string
}

/**
 * Every background job, by the name of its pg-boss queue. A job whose feature is off is undefined,
 * so the runner removes a schedule that an earlier setup left behind.
 */
export function createJobs({ db, domains, analytics, kv, version }: JobsOptions) {
  const kvSync = kv && createKvSync({ db, kv })

  return {
    "domain-checks": {
      cron: "*/10 * * * *",
      run: createDomainChecker({ db, domains, analytics }),
    },
    // Caddy keeps no list of hostnames, so a self-hosted install has nothing to clean up.
    "hostname-cleanup":
      domains.setup === caddyDomainSetup
        ? undefined
        : { cron: "30 * * * *", run: createSetupReconciler({ db, domains }) },
    "kv-sync": kvSync && {
      cron: "*/2 * * * * *",
      runAtStart: true,
      run: kvSync.run,
      // From 2 seconds, doubling up to 5 minutes, for about 3 hours before the schedule starts over.
      retry: { limit: 40, delaySeconds: 2, maxDelaySeconds: 300 },
    },
    "receipt-purge": {
      cron: "45 * * * *",
      runAtStart: true,
      run: () => db.createReceipt.deleteMany({ where: { expiresAt: { lte: new Date() } } }),
    },
    "outbox-purge": {
      cron: "15 * * * *",
      runAtStart: true,
      run: () => purgeOutbox(db, { isSyncOn: kv !== undefined }),
    },
    // Daily, but the check itself asks slype.io only once a week.
    "update-check": version
      ? {
          cron: "20 4 * * *",
          runAtStart: true,
          run: createUpdateCheck({ db, version }),
        }
      : undefined,
  } satisfies ScheduledJobs
}
