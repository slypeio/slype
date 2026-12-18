import { isInviteRequired } from "../../lib/sign-up"
import { authedProcedure, publicProcedure } from "../procedures"

/**
 * What the dashboard needs before anyone signs in. It reads this at runtime rather than at build
 * time, because every install runs the same published image, so nothing here may be secret.
 */
const get = publicProcedure.handler(async ({ context }) => ({
  inviteRequired: await isInviteRequired(context.db, context.signUpMode ?? "open"),
  // The Highseat site the dashboard loads the tracker for, or null when tracking is off.
  highseatSite: context.analytics.site,
}))

/**
 * The newer release the last update check found, or null when this install runs the newest one or
 * the check is off. Signed-in users only, so a visitor cannot read how far behind an install is.
 */
const getUpdate = authedProcedure.handler(async ({ context }) => {
  if (!context.version) {
    return null
  }

  const instance = await context.db.instance.findFirst({ select: { latestVersion: true } })
  const latestVersion = instance?.latestVersion

  // Numeric collation orders `major.minor.patch` versions, so 0.10.0 sorts after 0.9.0.
  if (
    !latestVersion ||
    latestVersion.localeCompare(context.version, "en", { numeric: true }) <= 0
  ) {
    return null
  }

  return {
    version: latestVersion,
    releaseUrl: `https://github.com/slypeio/slype/releases/tag/v${latestVersion}`,
  }
})

export const instanceRouter = { get, getUpdate }
