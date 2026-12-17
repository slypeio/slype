import type { Prisma } from "@slype/database/client"
import { DAY_MS } from "@underpin/utils"
import type { ScheduledJobs } from "../lib/job-runner"
import type { Analytics } from "../services/analytics/client"
import type { KvStore } from "../services/cloudflare/kv"
import { caddyDomainSetup } from "../services/domains/caddy-setup"
import type { DomainServices } from "../services/domains/verification"
import { createDomainChecker } from "./domain-checker"
import { createKvSync } from "./kv-sync"
import { purgeOutbox } from "./outbox-purge"
import { createSetupReconciler } from "./setup-reconciler"

interface JobsOptions {
  db: Prisma.TransactionClient
  domains: DomainServices
  analytics?: Pick<Analytics, "track">
  /** The Worker's KV namespace. Without it, the KV sync is off. */
  kv?: KvStore
}

/**
 * Every background job, by the name of its pg-boss queue. A job whose feature is off is undefined,
 * so the runner removes a schedule that an earlier setup left behind.
 */
export function createJobs({ db, domains, analytics, kv }: JobsOptions) {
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
  } satisfies ScheduledJobs
}
