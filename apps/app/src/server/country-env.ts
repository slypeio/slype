import { fileURLToPath } from "node:url"
import { createEnv } from "@t3-oss/env-core"
import { z } from "zod"

/**
 * The one variable `bun run geo:update` reads. It sits apart from `env.ts`, because the image
 * build downloads the country database before any of the server's secrets exist.
 */
export const countryEnv = createEnv({
  server: {
    // A missing file only leaves the country of each click empty.
    COUNTRY_DATABASE_PATH: z
      .string()
      .default(fileURLToPath(new URL("../../data/country.mmdb", import.meta.url))),
  },
  runtimeEnv: process.env,
  // Compose passes an unset variable as an empty string, which counts as unset.
  emptyStringAsUndefined: true,
})
