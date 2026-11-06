import { describe, expect, it } from "bun:test"
import { createInviteToken, parseInviteToken } from "~/server/invites"

const SECRET = "test-secret-that-is-long-enough-to-pass"
const INVITE = {
  workspaceId: "0199f1f0-7a00-7000-8000-000000000001",
  invitedById: "0199f1f0-7a00-7000-8000-000000000002",
  role: "admin" as const,
}

describe("parseInviteToken", () => {
  it("should read back the invite it signed", () => {
    const token = createInviteToken(SECRET, INVITE, 1000)

    expect(parseInviteToken(SECRET, token)).toMatchObject({
      ...INVITE,
      expiresAt: 604_801_000,
    })
  })

  it("should give each invite its own ID", () => {
    const first = parseInviteToken(SECRET, createInviteToken(SECRET, INVITE))
    const second = parseInviteToken(SECRET, createInviteToken(SECRET, INVITE))

    expect(first?.id).not.toBe(second?.id)
  })

  it("should refuse a token signed with another secret", () => {
    const token = createInviteToken("another-secret", INVITE)

    expect(parseInviteToken(SECRET, token)).toBeUndefined()
  })

  it("should refuse a payload changed after signing", () => {
    const [, signature] = createInviteToken(SECRET, INVITE).split(".")
    const [forged] = createInviteToken(SECRET, { ...INVITE, role: "owner" }).split(".")

    expect(parseInviteToken(SECRET, `${forged}.${signature}`)).toBeUndefined()
  })

  it("should refuse a signature made for another purpose with the same secret", () => {
    const [payload] = createInviteToken(SECRET, INVITE).split(".")
    const plain = new Bun.CryptoHasher("sha256", SECRET).update(payload ?? "").digest("base64url")

    expect(parseInviteToken(SECRET, `${payload}.${plain}`)).toBeUndefined()
  })

  it("should refuse text that is not a token", () => {
    expect(parseInviteToken(SECRET, "")).toBeUndefined()
    expect(parseInviteToken(SECRET, "not-a-token")).toBeUndefined()
    expect(parseInviteToken(SECRET, "a.b.c")).toBeUndefined()
  })
})
