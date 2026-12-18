import type { Prisma } from "@slype/database/client"
import { DAY_MS } from "@underpin/utils"
import type { ScheduledJobs } from "../lib/job-runner"
import type { Analytics } from "../services/analytics/client"
import type { KvStore } from "../services/cloudflare/kv"
import type { DomainServices } from "../services/domains/verification"
import { createDomainChecker } from "./domain-checker"
import { createKvSync } from "./kv-sync"
import { purgeOutbox } from "./outbox-purge"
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
    // Retired. Left undefined so the runner removes the schedule an older version created.
    "hostname-cleanup": undefined,
    "kv-sync": kvSync && {
      cron: "*/2 * * * * *",
      runAtStart: true,
      run: kvSync.run,
      // From 2 seconds, doubling up to 5 minutes, for about 3 hours before the schedule starts over.
      retry: { limit: 40, delaySeconds: 2, maxDelaySeconds: 300 },
    },
    "oauth-cleanup": {
      cron: "5 * * * *",
      run: () =>
        db.oauthClient.deleteMany({
          where: {
            createdAt: { lt: new Date(Date.now() - DAY_MS) },
            credentials: { none: {} },
            consents: { none: {} },
            refreshTokens: { none: {} },
            accessTokens: { none: {} },
          },
        }),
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
