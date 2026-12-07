import { z } from "zod"

/** Text a person typed. Postgres rejects a NUL byte, so that would fail as a server error. */
export function createTextSchema(maxLength: number, emptyMessage = "Enter some text.") {
  return z
    .string()
    .trim()
    .min(1, emptyMessage)
    .max(maxLength)
    .refine(value => !value.includes("\0"), "Remove the NUL character.")
}

// A slug with a `.` or `..` segment could never match, because URL parsing removes those segments.
export const slugSchema = z
  .string()
  .max(255)
  .regex(
    /^[\p{L}\p{N}_.~-]+(\/[\p{L}\p{N}_.~-]+)*$/u,
    "Use letters, numbers, hyphens, underscores, dots, tildes and single inner slashes.",
  )
  .refine(
    slug => slug.split("/").every(segment => segment !== "." && segment !== ".."),
    "A slug cannot have a path segment made only of dots.",
  )
  // A redirect here could answer a certificate challenge for the domain.
  .refine(
    slug => slug.split("/")[0]?.toLowerCase() !== ".well-known",
    "A slug cannot start with .well-known.",
  )

// The transform stores what the redirect sends, and removes characters that URL parsing drops.
export const destinationSchema = z
  .url({ protocol: /^https?$/, error: "Enter a full URL that starts with https://." })
  .max(4096)
  // Credentials let a link show a trusted name, as in `https://bank.com@evil.com`.
  .refine(url => {
    if (!URL.canParse(url)) {
      return true
    }

    const { username, password } = new URL(url)

    return !username && !password
  }, "Remove the username and password from the URL.")
  .transform(url => new URL(url).href)

export const LINK_NOTES_MAX_LENGTH = 2000

/** The last page the link list reads, which keeps its row offset inside what Postgres takes. */
export const LINK_LIST_MAX_PAGE = 1_000_000

/** The columns the link list sorts by. Without one, the newest link comes first. */
export const LINK_SORTS = ["link", "createdAt", "clicks"] as const

export type LinkSort = (typeof LINK_SORTS)[number]

export const tagNameSchema = createTextSchema(50, "Enter a name.")

/** The tag palette, in the order the colour picker shows it. The database enum lists the same names. */
export const TAG_COLORS = [
  "gray",
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "violet",
  "pink",
] as const

export type TagColor = (typeof TAG_COLORS)[number]

export const tagColorSchema = z.enum(TAG_COLORS)
