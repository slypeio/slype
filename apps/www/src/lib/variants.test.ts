import { describe, expect, it } from "bun:test"
import { cn, SITE_TEXT_SIZES } from "~/lib/variants"

function byName(a: string, b: string) {
  return a.localeCompare(b)
}

describe("SITE_TEXT_SIZES", () => {
  it("should list every text size in styles.css", async () => {
    const css = await Bun.file(new URL("../styles.css", import.meta.url)).text()
    const sizes = [...css.matchAll(/^\s*--text-(site-[a-z]+(?:-[a-z]+)*):/gm)].map(
      ([, size]) => size ?? "",
    )

    expect(SITE_TEXT_SIZES.toSorted(byName)).toEqual(sizes.toSorted(byName))
  })
})

describe("cn", () => {
  it("should keep a site size next to a text colour", () => {
    expect(cn("text-site-label text-ink", "text-brand-ink")).toBe("text-site-label text-brand-ink")
  })

  it("should let a later site size replace an earlier one", () => {
    expect(cn("text-site-button", "text-site-label")).toBe("text-site-label")
  })
})
