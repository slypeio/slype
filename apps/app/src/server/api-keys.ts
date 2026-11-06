import { createHash, randomBytes } from "node:crypto"

export const API_KEY_SCOPES = ["links:read", "links:write", "tags:read", "tags:write"] as const

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number]

/** Creates a key with 256 random bits. The caller shows it once and stores only its hash. */
export function generateApiKey() {
  return `wend_${randomBytes(32).toString("base64url")}`
}

/** A fast hash is enough here, because a random key cannot be guessed the way a password can. */
export function hashApiKey(key: string) {
  return createHash("sha256").update(key).digest("hex")
}
