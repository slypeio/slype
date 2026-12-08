/**
 * The site's build-time settings, inlined into the prerendered pages. The Turnstile site key is
 * public: it sits in the page's widget. Unset, as in a fork, the page shows no waitlist form, and
 * the Worker's own settings (`wrangler.jsonc`) turn the route off.
 */
// An unset variable reaches the bundle as "" when the build environment names it empty, so `||`
// is the operator here.
/* oxlint-disable typescript/prefer-nullish-coalescing */
export const env = {
  VITE_TURNSTILE_SITE_KEY: import.meta.env.VITE_TURNSTILE_SITE_KEY || undefined,
}
/* oxlint-enable typescript/prefer-nullish-coalescing */
