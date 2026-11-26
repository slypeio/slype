import { isInviteRequired } from "../../lib/sign-up"
import { publicProcedure } from "../procedures"

/**
 * What the dashboard needs before anyone signs in. It reads this at runtime rather than at build
 * time, because every install runs the same published image, so nothing here may be secret.
 */
const get = publicProcedure.handler(async ({ context }) => ({
  inviteRequired: await isInviteRequired(context.db, context.signUpMode ?? "open"),
  // The Highseat site the dashboard loads the tracker for, or null when tracking is off.
  highseatSite: context.analytics.site,
}))

export const instanceRouter = { get }
