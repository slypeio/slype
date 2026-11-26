import type { CountryLookup } from "@slype/redirect"
import { type GeoDatabase, openGeoDatabase } from "@underpin/analytics/geo"
import { resolveClientIp } from "@underpin/utils/http"
import { findSocketAddress } from "../lib/client-ip"

interface CountryLookupOptions {
  path: string
  trustedProxies: string[]
}

function openDatabase(path: string): GeoDatabase | undefined {
  try {
    return openGeoDatabase(path)
  } catch {
    console.warn(
      `No country database at ${path}, so clicks have no country. Run bun run geo:update.`,
    )
  }
}

/**
 * Finds a visitor's country in a local MMDB file. The address is the TCP peer, or the client a
 * trusted proxy names, so the request must pass through `createFetch`. It lives only for this
 * call, and only the country leaves. An address with no country of its own counts in the country
 * its block is registered to. A file that is missing or corrupt turns the lookup off, and never
 * stops the server.
 */
export function createCountryLookup({ path, trustedProxies }: CountryLookupOptions): CountryLookup {
  const database = openDatabase(path)

  return {
    findCountry(request) {
      if (!database) {
        return null
      }

      const client = resolveClientIp(request.headers, {
        trustedProxies,
        socketAddress: findSocketAddress(request),
      })

      if (!client) {
        return null
      }

      // The database gives an empty string for an address it cannot place.
      const country = database.lookupCountry(client.ip)

      return country === "" ? null : country
    },
  }
}
