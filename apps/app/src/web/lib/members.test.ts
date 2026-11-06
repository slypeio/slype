import { describe, expect, it } from "bun:test"
import { getInviteUrl, getRemovalNote, getRoleWithArticle } from "~/web/lib/members"

describe("getInviteUrl", () => {
  it("should build a link on the dashboard's origin", () => {
    expect(getInviteUrl("https://app.wend.example", "abc.def")).toBe(
      "https://app.wend.example/invite/abc.def",
    )
  })
})

describe("getRemovalNote", () => {
  it("should mention no keys when the person created none", () => {
    expect(getRemovalNote({ apiKeyCount: 0 })).toBe("They lose access at once.")
  })

  it("should name a single key", () => {
    expect(getRemovalNote({ apiKeyCount: 1 })).toBe(
      "They lose access at once, and the API key they created stops working.",
    )
  })

  it("should count several keys", () => {
    expect(getRemovalNote({ apiKeyCount: 3 })).toBe(
      "They lose access at once, and the 3 API keys they created stop working.",
    )
  })
})

describe("getRoleWithArticle", () => {
  it("should use the article each role takes", () => {
    expect(getRoleWithArticle("owner")).toBe("an owner")
    expect(getRoleWithArticle("admin")).toBe("an admin")
    expect(getRoleWithArticle("member")).toBe("a member")
  })
})
