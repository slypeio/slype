import { downloadCountryDatabase } from "~/server/country-database"
import { COUNTRY_DATABASE_PATH } from "~/server/env"

const url = await downloadCountryDatabase(COUNTRY_DATABASE_PATH)

console.log(`Saved ${url} to ${COUNTRY_DATABASE_PATH}. Restart the server to load it.`)
