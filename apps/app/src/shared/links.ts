import { z } from "zod"

/** Text a person typed. Postgres rejects a NUL byte, so that would fail as a server error. */
export function createTextSchema(maxLength: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .refine(value => !value.includes("\0"), "Remove the NUL character.")
}

// A slug with a `.` or `..` segment could never match, because URL parsing removes those segments.
export const slugSchema = z
  .string()
  .max(255)
  .regex(
    /^[\p{L}\p{N}_.~-]+(\/[\p{L}\p{N}_.~-]+)*$/u,
    "Use letters, numbers, `-`, `_`, `.`, `~` and single inner slashes.",
  )
  .refine(
    slug => slug.split("/").every(segment => segment !== "." && segment !== ".."),
    "A slug cannot have `.` or `..` as a path segment.",
  )
  // A redirect here could answer a certificate challenge for the domain.
  .refine(
    slug => slug.split("/")[0]?.toLowerCase() !== ".well-known",
    "A slug cannot start with `.well-known`.",
  )

// The transform stores what the redirect sends, and removes characters that URL parsing drops.
export const destinationSchema = z
  .url({ protocol: /^https?$/, error: "Enter a full URL that starts with https://." })
  .max(4096)
  // Credentials let a link show a trusted name, as in `https://bank.com@evil.com`.
  .refine(url => {
    const parsed = URL.parse(url)

    return !parsed?.username && !parsed?.password
  }, "Remove the username and password from the URL.")
  .transform(url => new URL(url).href)

export const LINK_TITLE_MAX_LENGTH = 200
export const LINK_NOTES_MAX_LENGTH = 2000

export const tagNameSchema = createTextSchema(50)
