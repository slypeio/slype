import { describe, expect, it } from "bun:test"
import { ORPCError } from "@orpc/client"
import { isConflict, isRetryable, isSessionExpired } from "~/web/lib/errors"

describe("isRetryable", () => {
  it("should never retry a 4xx answer", () => {
    expect(isRetryable(0, new ORPCError("FORBIDDEN"))).toBe(false)
  })

  it("should retry a 5xx answer once", () => {
    const error = new ORPCError("INTERNAL_SERVER_ERROR")

    expect(isRetryable(0, error)).toBe(true)
    expect(isRetryable(1, error)).toBe(false)
  })

  it("should retry a request with no answer three times", () => {
    const error = new TypeError("Failed to fetch")

    expect(isRetryable(2, error)).toBe(true)
    expect(isRetryable(3, error)).toBe(false)
  })
})

describe("isSessionExpired", () => {
  it("should match a 401 answer only", () => {
    expect(isSessionExpired(new ORPCError("UNAUTHORIZED"))).toBe(true)
    expect(isSessionExpired(new ORPCError("FORBIDDEN"))).toBe(false)
    expect(isSessionExpired(new TypeError("Failed to fetch"))).toBe(false)
  })
})

describe("isConflict", () => {
  it("should match a 409 answer only", () => {
    expect(isConflict(new ORPCError("CONFLICT"))).toBe(true)
    expect(isConflict(new ORPCError("FORBIDDEN"))).toBe(false)
  })
})
