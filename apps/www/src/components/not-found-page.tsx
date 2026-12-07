import { ButtonLink } from "~/components/button-link"

export function NotFoundPage() {
  return (
    <section className="site-container flex flex-1 flex-col items-center justify-center py-24 text-center">
      <p className="font-mono text-site-small text-ink-muted">404</p>
      <h1 className="mt-2 font-display text-site-heading-mobile text-balance text-ink md:text-site-heading">
        This page does not exist.
      </h1>
      <ButtonLink href="/" className="mt-8">
        Go to the home page
      </ButtonLink>
    </section>
  )
}
