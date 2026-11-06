import { db } from "@wend/database"
import { createRedirectHandler } from "@wend/redirect"
import { createPostgresClickStorage, createPostgresLinkLookup } from "@wend/redirect/postgres"
import { createBackgroundTasks } from "~/server/shutdown"

export const linkLookup = createPostgresLinkLookup(db)
export const clickStorage = createPostgresClickStorage(db)
export const backgroundTasks = createBackgroundTasks()

const redirectHandler = createRedirectHandler({ linkLookup, clickStorage })

export function handleRedirect(request: Request) {
  return redirectHandler(request, backgroundTasks.waitUntil)
}
