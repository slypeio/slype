import { createHash, randomBytes } from "node:crypto"

const KEY_PREFIX = "slype_"

export function findBearerToken(authorization: string | null) {
  return authorization?.match(/^Bearer (\S+)$/i)?.[1]
}

export function getKeyPrefix(key: string) {
  return key.slice(0, KEY_PREFIX.length + 6)
}

/** Issue a random key for one-time display and its lookup hash for storage. */
export function generateApiKey() {
  const key = `${KEY_PREFIX}${randomBytes(32).toString("base64url")}`

  return { key, hashedKey: hashApiKey(key), prefix: getKeyPrefix(key) }
}

/** Keys have 256 random bits. Keep the SHA-256 lookup compatible with existing keys. */
export function hashApiKey(key: string) {
  return createHash("sha256").update(key).digest("hex")
}
