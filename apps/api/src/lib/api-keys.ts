import { createHash, randomBytes } from "node:crypto"

/** Issue a random key for one-time display and its lookup hash for storage. */
export function generateApiKey() {
  const key = `slype_${randomBytes(32).toString("base64url")}`

  return { key, hashedKey: hashApiKey(key) }
}

/** Keys have 256 random bits. Keep the SHA-256 lookup compatible with existing keys. */
export function hashApiKey(key: string) {
  return createHash("sha256").update(key).digest("hex")
}
