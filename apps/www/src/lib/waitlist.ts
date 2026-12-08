import type { EmailRejectReason } from "@underpin/email"
import {
  ChuteAddressRejectedError,
  ChuteError,
  ChuteResubscribeError,
  createChuteClient,
} from "@underpin/email/chute"

/** The key of the "Cloud waitlist" topic in Slype's Chute workspace. */
const WAITLIST_TOPIC = "cloud-waitlist"

/** Where Chute keeps the source of a contact it creates. */
const WAITLIST_SOURCE = "slype.io"

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
const TURNSTILE_TIMEOUT_MS = 5000
const MAX_EMAIL_LENGTH = 254

/** What the form says when Chute refuses an address, for each reason Chute gives. */
const REJECT_MESSAGES: Record<EmailRejectReason, string> = {
  invalid_format: "Check the address for a typo.",
  no_mail_host: "This domain cannot receive email. Check the address for a typo.",
  disposable: "Use a permanent address, not a disposable one.",
  blocked: "This address cannot join the waitlist.",
  unknown: "This address cannot receive email. Try a different one.",
}

/**
 * The waitlist's settings. Every one is optional, and the route is off unless all four are set.
 * An empty value counts as unset.
 */
export interface WaitlistEnv {
  CHUTE_URL?: string
  CHUTE_API_KEY?: string
  CHUTE_WORKSPACE?: string
  TURNSTILE_SECRET_KEY?: string
}

interface WaitlistConfig {
  chuteUrl: string
  chuteApiKey: string
  chuteWorkspace: string
  turnstileSecret: string
}

interface WaitlistOptions {
  /** Turnstile's siteverify endpoint. Tests point it at a stub. */
  siteverifyUrl?: string
}

/** The four settings, or `undefined` when any is missing, which turns the route off. */
function findConfig(env: WaitlistEnv): WaitlistConfig | undefined {
  const { CHUTE_URL, CHUTE_API_KEY, CHUTE_WORKSPACE, TURNSTILE_SECRET_KEY } = env

  if (!CHUTE_URL || !CHUTE_API_KEY || !CHUTE_WORKSPACE || !TURNSTILE_SECRET_KEY) {
    return
  }

  return {
    chuteUrl: CHUTE_URL,
    chuteApiKey: CHUTE_API_KEY,
    chuteWorkspace: CHUTE_WORKSPACE,
    turnstileSecret: TURNSTILE_SECRET_KEY,
  }
}

function reply(status: number, message: string) {
  return Response.json({ message }, { status, headers: { "cache-control": "no-store" } })
}

/** The address and the Turnstile token from the form's JSON body, or `undefined`. */
async function findInput(request: Request) {
  const body: unknown = await request.json().catch(() => undefined)
  if (typeof body !== "object" || body === null) {
    return
  }

  const { email, token } = body as Record<string, unknown>
  if (typeof email !== "string" || typeof token !== "string") {
    return
  }

  const address = email.trim()
  if (!address || address.length > MAX_EMAIL_LENGTH || !/^[^\s@]+@[^\s@]+$/.test(address)) {
    return
  }

  return { email: address, token }
}

/**
 * Asks Turnstile whether the token is valid. The visitor's IP stays out of the request, as it
 * stays out of everything Slype stores.
 */
async function verifyTurnstile(secret: string, token: string, url: string) {
  try {
    const response = await fetch(url, {
      method: "POST",
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    })
    if (!response.ok) {
      return false
    }

    const { success } = (await response.json()) as { success?: unknown }
    return success === true
  } catch {
    return false
  }
}

/**
 * Answers a `POST` to `/api/waitlist`: checks the Turnstile token, then subscribes the address to
 * the cloud waitlist topic in Chute, which sends a confirmation email first. Answers 404 when the
 * waitlist is not set up, so a fork without the settings serves no form and no route.
 */
export async function handleWaitlist(
  request: Request,
  env: WaitlistEnv,
  { siteverifyUrl = SITEVERIFY_URL }: WaitlistOptions = {},
) {
  const config = findConfig(env)
  if (!config) {
    return reply(404, "Not found.")
  }

  if (request.method !== "POST") {
    return reply(405, "Use POST.")
  }

  const input = await findInput(request)
  if (!input) {
    return reply(400, "Enter a valid email address.")
  }

  if (!(await verifyTurnstile(config.turnstileSecret, input.token, siteverifyUrl))) {
    return reply(400, "The check that you are human failed. Reload the page and try again.")
  }

  const chute = createChuteClient({
    url: config.chuteUrl,
    apiKey: config.chuteApiKey,
    workspace: config.chuteWorkspace,
  })

  try {
    await chute.subscribe({
      email: input.email,
      source: WAITLIST_SOURCE,
      topics: [WAITLIST_TOPIC],
      doubleOptIn: true,
      userAgent: request.headers.get("user-agent") ?? undefined,
      pageUrl: request.headers.get("referer") ?? undefined,
    })
  } catch (error) {
    if (error instanceof ChuteAddressRejectedError) {
      return reply(422, REJECT_MESSAGES[error.reason])
    }

    if (error instanceof ChuteError && error.status === 429) {
      return reply(429, "Too many attempts. Try again later.")
    }

    // An address that unsubscribed gets the same answer as a new one, so the form never says
    // whether an address is on the list.
    if (!(error instanceof ChuteResubscribeError)) {
      console.error("The waitlist signup failed:", error)
      return reply(502, "The signup failed. Try again later.")
    }
  }

  return reply(200, "Check your inbox to confirm your address.")
}
