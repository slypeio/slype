import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile"
import { type FormEvent, useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Button } from "~/components/button"
import { Input } from "~/components/input"
import { WAITLIST_PRIVACY_PATH } from "~/lib/links"
import { cn } from "~/lib/variants"
import { WAITLIST_PATH } from "~/lib/waitlist-path"

const ERROR_CODES_URL =
  "https://developers.cloudflare.com/turnstile/troubleshooting/client-side-errors/error-codes/"

type Status =
  | { state: "idle" }
  | { state: "pending" }
  | { state: "done" | "failed"; message: string }

interface WaitlistFormProps {
  siteKey: string
}

/**
 * The cloud waitlist's form. Turnstile runs its check when the visitor submits, not on page load,
 * so a challenge is spent only on a real signup. Its box stays out of the layout until then.
 */
export function WaitlistForm({ siteKey }: WaitlistFormProps) {
  const turnstile = useRef<TurnstileInstance>(null)
  const isTurnstileReady = useRef(false)
  // The submit waits here until Turnstile ends its check through one of its callbacks.
  const pendingToken = useRef<((token: string | undefined) => void) | null>(null)
  const [isChallengeShown, setIsChallengeShown] = useState(false)
  const [status, setStatus] = useState<Status>({ state: "idle" })
  const inputId = useId()

  function settleToken(token: string | undefined) {
    pendingToken.current?.(token)
    pendingToken.current = null
  }

  function findToken() {
    if (!isTurnstileReady.current) {
      return Promise.resolve(undefined)
    }

    return new Promise<string | undefined>(resolve => {
      pendingToken.current = resolve
      flushSync(() => setIsChallengeShown(true))
      turnstile.current?.execute()
    })
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const email = new FormData(event.currentTarget).get("email")
    setStatus({ state: "pending" })

    const token = await findToken()

    try {
      const response = await fetch(WAITLIST_PATH, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, token: token ?? "" }),
      })
      const { message } = (await response.json()) as { message: string }
      setStatus({ state: response.ok ? "done" : "failed", message })
    } catch {
      setStatus({ state: "failed", message: "The signup failed. Try again later." })
    }

    // A token works once, so the next attempt needs a fresh check.
    setIsChallengeShown(false)
    turnstile.current?.reset()
  }

  if (status.state === "done") {
    return (
      <output className="block rounded-lg bg-success-subtle px-3 py-2.5 text-site-note text-success-ink">
        {status.message}
      </output>
    )
  }

  return (
    <form onSubmit={submit} className="relative flex flex-col gap-2">
      <label htmlFor={inputId} className="sr-only">
        Email address
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={inputId}
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          required
          className="flex-1"
        />
        <Button type="submit" variant="primary" size="md" isPending={status.state === "pending"}>
          Join the waitlist
        </Button>
      </div>
      <p className="text-site-note text-ink-muted">
        We'll ask you to confirm your email and let you know when Slype Cloud opens to more people.{" "}
        <a href={WAITLIST_PRIVACY_PATH} className="underline decoration-current/40 hover:text-ink">
          See how we handle your waitlist data
        </a>
        .
      </p>
      {status.state === "failed" && (
        <p role="alert" className="text-site-note text-danger-ink">
          {status.message}
        </p>
      )}
      <Turnstile
        ref={turnstile}
        siteKey={siteKey}
        className={cn(!isChallengeShown && "absolute")}
        options={{ appearance: "execute", execution: "execute", size: "flexible" }}
        onWidgetLoad={() => {
          isTurnstileReady.current = true
        }}
        onSuccess={token => settleToken(token)}
        onError={code => {
          console.error(`Turnstile error ${code}: ${ERROR_CODES_URL}`)
          settleToken(undefined)
        }}
        onExpire={() => settleToken(undefined)}
        onTimeout={() => settleToken(undefined)}
        onUnsupported={() => settleToken(undefined)}
      />
    </form>
  )
}
