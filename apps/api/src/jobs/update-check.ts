import type { Prisma } from "@slype/database/client"
import { DAY_MS } from "@underpin/utils"
import { z } from "zod"

interface UpdateCheckOptions {
  db: Prisma.TransactionClient
  version: string // The running release, such as 0.2.0.
}

const UPDATE_CHECK_URL = "https://slype.io/api/update-check"

const CHECK_INTERVAL_MS = 7 * DAY_MS
const TIMEOUT_MS = 10_000

const answerSchema = z.object({ latestVersion: z.string().nullable() })

/** Sends the check. Throws when slype.io cannot be reached or gives no answer. */
async function requestLatestVersion(installId: string, version: string) {
  const response = await fetch(UPDATE_CHECK_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ installId, version }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })

  if (!response.ok) {
    throw new Error(`slype.io answered ${response.status}`)
  }

  return answerSchema.parse(await response.json()).latestVersion
}

/**
 * Asks slype.io for the newest release at most once a week, and stores the answer for the
 * dashboard. The request carries this install's random id and the running version, and nothing
 * else. slype.io counts the ids to tell roughly how many installs exist. A failed check logs one
 * warning and runs again with the next day's job.
 */
export function createUpdateCheck({ db, version }: UpdateCheckOptions) {
  return async () => {
    const instance = (await db.instance.findFirst()) ?? (await db.instance.create({ data: {} }))

    if (instance.checkedAt && Date.now() - instance.checkedAt.getTime() < CHECK_INTERVAL_MS) {
      return
    }

    let latestVersion: string | null

    try {
      latestVersion = await requestLatestVersion(instance.id, version)
    } catch (error) {
      console.warn(
        `The update check failed: ${error instanceof Error ? error.message : String(error)}`,
      )
      return
    }

    // Null means slype.io could not read the releases, so the last known one stays.
    await db.instance.update({
      where: { id: instance.id },
      data: { latestVersion: latestVersion ?? undefined, checkedAt: new Date() },
    })
  }
}
