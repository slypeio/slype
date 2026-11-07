import { countryEnv } from "../src/country-env"
import { downloadCountryDatabase } from "../src/services/country-database"

const url = await downloadCountryDatabase(countryEnv.COUNTRY_DATABASE_PATH)

console.log(`Saved ${url} to ${countryEnv.COUNTRY_DATABASE_PATH}. Restart the server to load it.`)
