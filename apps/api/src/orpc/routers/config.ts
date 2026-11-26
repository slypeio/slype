import { publicProcedure } from "../procedures"

/**
 * What the dashboard reads at runtime rather than at build time, because every install runs the
 * same published image. Anyone may read it, so it holds nothing secret.
 */
const get = publicProcedure.handler(({ context }) => ({ highseatSite: context.analytics.site }))

export const configRouter = { get }
