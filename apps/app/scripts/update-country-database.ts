import { downloadCountryDatabase } from "~/server/country-database"
import { countryEnv } from "~/server/country-env"

const url = await downloadCountryDatabase(countryEnv.COUNTRY_DATABASE_PATH)

console.log(`Saved ${url} to ${countryEnv.COUNTRY_DATABASE_PATH}. Restart the server to load it.`)
