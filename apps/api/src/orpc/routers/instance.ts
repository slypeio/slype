import { isInviteRequired } from "../../lib/sign-up"
import { publicProcedure } from "../procedures"

/** What the sign-in and sign-up pages need before anyone signs in. */
const get = publicProcedure.handler(async ({ context }) => ({
  inviteRequired: await isInviteRequired(context.db, context.signUpMode ?? "open"),
}))

export const instanceRouter = { get }
