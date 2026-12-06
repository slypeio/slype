import { createHash } from "node:crypto"
import { Resolver } from "node:dns/promises"

export interface DnsResolver {
  /** Returns each TXT record as its chunks, like `resolveTxt` in `node:dns`. */
  resolveTxt(name: string): Promise<string[][]>
}

/** What a lookup proved. `unknown` means DNS failed, which says nothing about the record. */
export type RecordCheck = "found" | "missing" | "unknown"

const RECORD_PREFIX = "_slype-challenge"

// A name IANA reserves and keeps online, whose TXT records exist on every working resolver.
export const DNS_CANARY_NAME = "example.com"

// The answers that mean the name or its TXT record does not exist. Every other error is a failure.
const NO_RECORD_CODES = new Set(["ENOTFOUND", "ENODATA"])

function isNoRecordError(error: unknown) {
  return error instanceof Error && "code" in error && NO_RECORD_CODES.has(String(error.code))
}

type TxtResolver = Pick<Resolver, "resolveTxt">

function createSystemResolver(): TxtResolver {
  return new Resolver({ timeout: 5000, tries: 2 })
}

/**
 * Each lookup gets its own `Resolver`, because Bun's instance keeps the first answer for a name. A
 * check that ran before the owner added the record would otherwise miss it until a restart.
 */
export function createDnsResolver(createResolver = createSystemResolver): DnsResolver {
  return {
    resolveTxt: name => createResolver().resolveTxt(name),
  }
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
    value: `slype-verify=${digest.digest("hex").slice(0, 32)}`,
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

/** Looks up the canary name. A resolver that cannot find it cannot be trusted to report a miss. */
export async function isResolverHealthy(resolver: DnsResolver) {
  try {
    const records = await resolver.resolveTxt(DNS_CANARY_NAME)

    return records.length > 0
  } catch {
    return false
  }
}
