import { createHash } from "node:crypto"
import { Resolver } from "node:dns/promises"

export interface DnsResolver {
  /** Returns each TXT record as its chunks, like `resolveTxt` in `node:dns`. */
  resolveTxt(name: string): Promise<string[][]>
}

/** What a lookup proved. `unknown` means DNS failed, which says nothing about the record. */
export type RecordCheck = "found" | "missing" | "unknown"

const RECORD_PREFIX = "_wend-challenge"

// The answers that mean the name or its TXT record does not exist. Every other error is a failure.
const NO_RECORD_CODES = new Set(["ENOTFOUND", "ENODATA"])

function isNoRecordError(error: unknown) {
  return error instanceof Error && "code" in error && NO_RECORD_CODES.has(String(error.code))
}

export function createDnsResolver(): DnsResolver {
  return new Resolver({ timeout: 5000, tries: 2 })
}

/**
 * The TXT record that proves a workspace controls a hostname. The value is derived rather than
 * stored, so a workspace can get its record for a hostname that another workspace holds. It uses no
 * secret: it only has to differ per workspace, and rotating a secret would unverify every domain.
 */
export function getVerificationRecord(workspaceId: string, hostname: string) {
  const digest = createHash("sha256").update(`${workspaceId}:${hostname.toLowerCase()}`)

  return {
    type: "TXT",
    name: `${RECORD_PREFIX}.${hostname.toLowerCase()}`,
    value: `wend-verify=${digest.digest("hex").slice(0, 32)}`,
  }
}

export async function checkVerificationRecord(
  resolver: DnsResolver,
  workspaceId: string,
  hostname: string,
): Promise<RecordCheck> {
  const { name, value } = getVerificationRecord(workspaceId, hostname)

  try {
    const records = await resolver.resolveTxt(name)

    return records.some(chunks => chunks.join("") === value) ? "found" : "missing"
  } catch (error) {
    return isNoRecordError(error) ? "missing" : "unknown"
  }
}
