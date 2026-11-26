import { createHash, randomBytes } from "node:crypto"

/** Creates a key with 256 random bits. The caller shows it once and stores only its hash. */
export function generateApiKey() {
  return `slype_${randomBytes(32).toString("base64url")}`
}

/** A fast hash is enough here, because a random key cannot be guessed the way a password can. */
export function hashApiKey(key: string) {
  return createHash("sha256").update(key).digest("hex")
}
