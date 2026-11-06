import { z } from "zod"

const emailSchema = z.email("Enter a valid email address.")

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password."),
})

// `better-auth` accepts 8 to 128 characters by default.
export const signUpSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(100),
  email: emailSchema,
  password: z.string().min(8, "Use at least 8 characters.").max(128),
})

/** The search params of both auth pages: where to go once signed in. */
export const authSearchSchema = z.object({ redirect: z.string().optional() })
