import { describe, expect, it } from "bun:test"
import { ORPCError } from "@orpc/client"
import {
  getApiErrorMessage,
  getTakeoverRecord,
  isConflict,
  isForbidden,
  isRecordMissing,
  isRetryable,
  isSessionExpired,
  isStaleWrite,
} from "~/web/lib/errors"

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

describe("isStaleWrite", () => {
  it("should be true for a refused or missing row", () => {
    expect(isStaleWrite(new ORPCError("FORBIDDEN"))).toBe(true)
    expect(isStaleWrite(new ORPCError("NOT_FOUND"))).toBe(true)
  })

  it("should be false for any other failure", () => {
    expect(isStaleWrite(new ORPCError("CONFLICT"))).toBe(false)
    expect(isStaleWrite(new ORPCError("INTERNAL_SERVER_ERROR"))).toBe(false)
    expect(isStaleWrite(new Error("Network down"))).toBe(false)
  })
})

describe("isConflict", () => {
  it("should match a 409 answer only", () => {
    expect(isConflict(new ORPCError("CONFLICT"))).toBe(true)
    expect(isConflict(new ORPCError("FORBIDDEN"))).toBe(false)
  })
})

describe("getApiErrorMessage", () => {
  it("should name the rule a refused input broke", () => {
    const error = new ORPCError("BAD_REQUEST", {
      message: "Input validation failed",
      data: { issues: [{ message: "Enter a hostname, such as go.acme.com." }] },
    })

    expect(getApiErrorMessage(error)).toBe("Enter a hostname, such as go.acme.com.")
  })

  it("should use the error's own message otherwise", () => {
    const error = new ORPCError("CONFLICT", { message: "That domain is in use." })

    expect(getApiErrorMessage(error)).toBe("That domain is in use.")
  })
})

describe("getTakeoverRecord", () => {
  const record = { type: "TXT", name: "_wend-challenge.go.acme.com", value: "wend-verify=abc" }

  it("should read the record from a takeover conflict", () => {
    const error = new ORPCError("CONFLICT", { data: { record } })

    expect(getTakeoverRecord(error)).toEqual(record)
  })

  it("should find no record on a domain that can't be taken over", () => {
    const error = new ORPCError("CONFLICT", {
      message: "That domain belongs to another workspace, which must delete it first.",
    })

    expect(getTakeoverRecord(error)).toBeUndefined()
  })

  it("should ignore any other refusal", () => {
    const error = new ORPCError("FORBIDDEN", { data: { record } })

    expect(getTakeoverRecord(error)).toBeUndefined()
  })
})

describe("isForbidden", () => {
  it("should match a 403 answer only", () => {
    expect(isForbidden(new ORPCError("FORBIDDEN"))).toBe(true)
    expect(isForbidden(new ORPCError("UNAUTHORIZED"))).toBe(false)
    expect(isForbidden(new Error("Network down"))).toBe(false)
  })
})

describe("isRecordMissing", () => {
  it("should match a missing record and an ID that fails validation", () => {
    expect(isRecordMissing(new ORPCError("NOT_FOUND"))).toBe(true)
    expect(isRecordMissing(new ORPCError("BAD_REQUEST"))).toBe(true)
  })

  it("should leave other failures to the error page", () => {
    expect(isRecordMissing(new ORPCError("INTERNAL_SERVER_ERROR"))).toBe(false)
  })
})
