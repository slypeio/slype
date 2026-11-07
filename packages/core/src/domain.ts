import { z } from "zod"

export const domainUrlSchema = z
  .url({ protocol: /^https?$/, error: "Enter a full URL, such as https://acme.com." })
  .max(2048, "Use at most 2048 characters.")

/** A URL field in a form. An empty field clears the stored URL. */
export const optionalDomainUrlSchema = z
  .string()
  .trim()
  .pipe(z.union([z.literal(""), domainUrlSchema]))
  .transform(value => (value === "" ? null : value))
