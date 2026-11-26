// A DNS name holds 253 characters, and the 17 in `_slype-challenge.` come first, so a longer hostname
// could never verify.
const MAX_HOSTNAME_LENGTH = 236
const LABEL_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/

// Anything that makes the value more than a hostname: a scheme, port, path, credentials or escape.
const FORBIDDEN_CHARACTERS = /[/\\:@?#%\s]/

/**
 * Returns the form a hostname is stored and compared in: lowercase, with no trailing dot, and with
 * international names in punycode. Returns nothing unless the value is a public DNS name, so a
 * single label, an IP address and a wildcard are all refused.
 */
export function parseHostname(value: string) {
  const trimmed = value.trim()

  if (FORBIDDEN_CHARACTERS.test(trimmed)) {
    return
  }

  const hostname = URL.parse(`http://${trimmed}`)?.hostname.replace(/\.$/, "")

  if (!hostname || hostname.length > MAX_HOSTNAME_LENGTH) {
    return
  }

  const labels = hostname.split(".")
  const isNumeric = /^\d+$/.test(labels.at(-1) ?? "")

  if (labels.length < 2 || isNumeric || !labels.every(label => LABEL_PATTERN.test(label))) {
    return
  }

  return hostname
}
