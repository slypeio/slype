import { ORPCError } from "@orpc/client"

// How many more tries a request gets when it received no answer at all.
const NETWORK_RETRIES = 3

/** Whether a failed query asks again. A 4xx answer would come back the same the second time. */
export function isRetryable(failureCount: number, error: unknown) {
  if (!(error instanceof ORPCError)) {
    return failureCount < NETWORK_RETRIES
  }

  return error.status >= 500 && failureCount < 1
}

/** Whether the API refused a request because the session ended. */
export function isSessionExpired(error: unknown) {
  return error instanceof ORPCError && error.status === 401
}

/** Whether the API refused a request because the value already exists. */
export function isConflict(error: unknown) {
  return error instanceof ORPCError && error.status === 409
}
