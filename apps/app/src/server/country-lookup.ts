import { readFileSync } from "node:fs"
import type { CountryLookup } from "@wend/redirect"
import { type CountryResponse, Reader } from "maxmind"
import { findClientIp } from "~/server/client-ip"

interface CountryLookupOptions {
  path: string
  trustedProxies: string[]
}

// DB-IP marks an address with no known country as `ZZ`.
const UNKNOWN_COUNTRY = "ZZ"

function openDatabase(path: string) {
  try {
    return new Reader<CountryResponse>(readFileSync(path))
  } catch {
    console.warn(
      `No country database at ${path}, so clicks have no country. Run bun run geo:update.`,
    )
  }
}

/**
 * Finds a visitor's country in a local MMDB file. The address comes from `x-forwarded-for`, so the
 * request must pass through `createFetch`. It lives only for this call, and only the country leaves.
 * A file that is missing or corrupt turns the lookup off, and never stops the server.
 */
export function createCountryLookup({ path, trustedProxies }: CountryLookupOptions): CountryLookup {
  const database = openDatabase(path)

  return {
    findCountry(request) {
      const ip = database && findClientIp(request.headers, trustedProxies)

      if (!ip) {
        return null
      }

      const country = database.get(ip)?.country?.iso_code

      return country && country !== UNKNOWN_COUNTRY ? country : null
    },
  }
}
