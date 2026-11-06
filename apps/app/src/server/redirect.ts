import { db } from "@wend/database"
import { createRedirectHandler } from "@wend/redirect"
import { createPostgresClickStorage, createPostgresLinkLookup } from "@wend/redirect/postgres"

export const linkLookup = createPostgresLinkLookup(db)
export const clickStorage = createPostgresClickStorage(db)
export const handleRedirect = createRedirectHandler({ linkLookup, clickStorage })
