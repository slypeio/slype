const HOME = "/"

// Parsing against a throwaway origin shows where the browser would really go, which catches
// `//evil.example` and `/\evil.example` as well as full URLs.
const PROBE_ORIGIN = "https://slype.invalid"

/** The path to open after sign-in. A `redirect` value that leaves this site falls back to home. */
export function getSafeRedirect(redirect: string | undefined) {
  if (!redirect?.startsWith("/")) {
    return HOME
  }

  try {
    const url = new URL(redirect, PROBE_ORIGIN)

    // Dot segments collapse during parsing, so `/.//evil.example` only shows its `//` here.
    if (url.origin !== PROBE_ORIGIN || url.pathname.startsWith("//")) {
      return HOME
    }

    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return HOME
  }
}

/** The sign-in page, which returns to `path` afterwards. Home needs no `redirect` value. */
export function getSignInUrl(path: string) {
  return path === HOME ? "/sign-in" : `/sign-in?redirect=${encodeURIComponent(path)}`
}

/** The invite token in a `redirect` to an invite page, so sign-up can send it to the server. */
export function findInviteToken(redirect: string | undefined) {
  return getSafeRedirect(redirect).match(/^\/invite\/([\w.-]+)$/)?.[1]
}
