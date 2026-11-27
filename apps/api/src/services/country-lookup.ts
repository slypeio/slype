import type { CountryLookup } from "@slype/redirect"
import { type GeoDatabase, openGeoDatabase } from "@underpin/analytics/geo"
import { findClientAddress } from "../lib/client-ip"

interface CountryLookupOptions {
  path: string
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
 * Finds a visitor's country in a local MMDB file. The address is the client `createFetch` found,
 * so the request must pass through it. It lives only for this
 * call, and only the country leaves. An address with no country of its own counts in the country
 * its block is registered to. A file that is missing or corrupt turns the lookup off, and never
 * stops the server.
 */
export function createCountryLookup({ path }: CountryLookupOptions): CountryLookup {
  const database = openDatabase(path)

  return {
    findCountry(request) {
      if (!database) {
        return null
      }

      const client = findClientAddress(request)

      if (!client) {
        return null
      }

      // The database gives an empty string for an address it cannot place.
      const country = database.lookupCountry(client)

      return country === "" ? null : country
    },
  }
}
