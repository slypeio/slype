import { mkdir, rename, rm } from "node:fs/promises"
import { dirname } from "node:path"
import { Reader } from "mmdb-lib"

interface DownloadOptions {
  download?: (url: string) => Promise<Response>
  now?: Date
}

const DOWNLOAD_BASE_URL = "https://download.db-ip.com/free"

function getDownloadUrl(year: number, month: number) {
  const date = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7)

  return `${DOWNLOAD_BASE_URL}/dbip-country-lite-${date}.mmdb.gz`
}

/**
 * Downloads DB-IP's IP to Country Lite database, which needs no account. DB-IP licenses it under
 * CC BY 4.0, so any page that shows its data must credit DB-IP. A new month's file can appear a few
 * days late, so this falls back to the month before. The rename keeps a partial or invalid download
 * from replacing a working file.
 */
export async function downloadCountryDatabase(
  path: string,
  { download = fetch, now = new Date() }: DownloadOptions = {},
) {
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth()
  const urls = [getDownloadUrl(year, month), getDownloadUrl(year, month - 1)]

  for (const url of urls) {
    const response = await download(url)

    if (!response.ok) {
      continue
    }

    const data = Buffer.from(Bun.gunzipSync(await response.bytes()))
    const temporaryPath = `${path}.tmp`

    // The reader throws on a file that is not a valid database.
    new Reader(data)

    await mkdir(dirname(path), { recursive: true })
    await Bun.write(temporaryPath, data)
    await rename(temporaryPath, path).catch(async (error: unknown) => {
      await rm(temporaryPath, { force: true })
      throw error
    })

    return url
  }

  throw new Error(`Could not download the country database from ${urls.join(" or ")}`)
}
