import { describe, expect, it } from "bun:test"
import { destinationSchema, slugSchema, tagNameSchema } from "~/shared/links"

function getMessage(result: { error?: { issues: { message: string }[] } }) {
  return result.error?.issues[0]?.message
}

describe("tagNameSchema", () => {
  it("should ask for a name when it is empty", () => {
    expect(getMessage(tagNameSchema.safeParse("   "))).toBe("Enter a name.")
  })

  it("should trim a name", () => {
    expect(tagNameSchema.parse(" launch ")).toBe("launch")
  })
})

describe("slugSchema", () => {
  it("should word its errors with no code formatting", () => {
    const messages = ["a b", "a/../b", ".well-known/x"].map(slug =>
      getMessage(slugSchema.safeParse(slug)),
    )

    expect(messages.every(message => message && !message.includes("`"))).toBe(true)
  })
})

describe("destinationSchema", () => {
  it("should normalize a URL", () => {
    expect(destinationSchema.parse("https://acme.com")).toBe("https://acme.com/")
  })

  it("should refuse credentials", () => {
    const result = destinationSchema.safeParse("https://bank.com@evil.com")

    expect(getMessage(result)).toContain("username and password")
  })

  it("should refuse text that is not a URL", () => {
    expect(getMessage(destinationSchema.safeParse("acme.com"))).toContain("https://")
  })
})
