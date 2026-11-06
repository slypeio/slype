const HOME = "/"

// Parsing against a throwaway origin shows where the browser would really go, which catches
// `//evil.example` and `/\evil.example` as well as full URLs.
const PROBE_ORIGIN = "https://wend.invalid"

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
