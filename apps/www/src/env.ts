/**
 * The site's build-time settings, inlined into the prerendered pages. Each is public: the
 * Turnstile site key sits in the page's widget, and the Highseat site id and proxy path sit in the
 * tracker's script tag. Unset, as in a fork, the page shows no waitlist form and loads no tracker,
 * and the Worker's own settings (`wrangler.jsonc`) turn its routes off.
 */
// An unset variable reaches the bundle as "" when the build environment names it empty, so `||`
// is the operator here.
/* oxlint-disable typescript/prefer-nullish-coalescing */
export const env = {
  VITE_TURNSTILE_SITE_KEY: import.meta.env.VITE_TURNSTILE_SITE_KEY || undefined,
  VITE_HIGHSEAT_SITE: import.meta.env.VITE_HIGHSEAT_SITE || undefined,
  VITE_HIGHSEAT_PATH: import.meta.env.VITE_HIGHSEAT_PATH || undefined,
}
/* oxlint-enable typescript/prefer-nullish-coalescing */
