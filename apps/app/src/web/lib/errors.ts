import { getErrorMessage } from "@dirstack/utils"
import { ORPCError } from "@orpc/client"
import { z } from "zod"

// How many more tries a request gets when it received no answer at all.
const NETWORK_RETRIES = 3

/** Whether a failed query asks again. A 4xx answer would come back the same the second time. */
export function isRetryable(failureCount: number, error: unknown) {
  if (!(error instanceof ORPCError)) {
    return failureCount < NETWORK_RETRIES
  }

  return error.status >= 500 && failureCount < 1
}

const issuesSchema = z.object({ issues: z.array(z.object({ message: z.string() })).min(1) })

const recordSchema = z.object({
  record: z.object({ type: z.string(), name: z.string(), value: z.string() }),
})

/** The words to show for a failed request. A refused input names the field's own rule. */
export function getApiErrorMessage(error: unknown) {
  const issues = error instanceof ORPCError ? issuesSchema.safeParse(error.data) : undefined

  return issues?.data?.issues[0]?.message ?? getErrorMessage(error)
}

/** The DNS record that would take a hostname over from a workspace that never proved it. */
export function getTakeoverRecord(error: unknown) {
  if (isConflict(error) && error instanceof ORPCError) {
    return recordSchema.safeParse(error.data).data?.record
  }
}

/** Whether the API refused a request because the session ended. */
export function isSessionExpired(error: unknown) {
  return error instanceof ORPCError && error.status === 401
}

/** Whether the API refused a request because the caller lacks the role or membership. */
export function isForbidden(error: unknown) {
  return error instanceof ORPCError && error.status === 403
}

/** Whether a page's record is missing, or its ID in the URL could never name one. */
export function isRecordMissing(error: unknown) {
  return error instanceof ORPCError && (error.status === 404 || error.status === 400)
}

/** Whether the API refused a write because the row changed or left: the screen is out of date. */
export function isStaleWrite(error: unknown) {
  return error instanceof ORPCError && (error.status === 403 || error.status === 404)
}

/** Whether the API refused a request because the value already exists. */
export function isConflict(error: unknown) {
  return error instanceof ORPCError && error.status === 409
}
