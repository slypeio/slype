import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { downloadCountryDatabase } from "~/server/country-database"

const FIXTURE_PATH = new URL("testdata/country-test.mmdb", import.meta.url).pathname
const NOW = new Date("2026-01-15T12:00:00Z")
const JANUARY_URL = "https://download.db-ip.com/free/dbip-country-lite-2026-01.mmdb.gz"
const DECEMBER_URL = "https://download.db-ip.com/free/dbip-country-lite-2025-12.mmdb.gz"

async function createArchive() {
  return new Response(Bun.gzipSync(await Bun.file(FIXTURE_PATH).bytes()))
}

describe("downloadCountryDatabase", () => {
  let directory: string
  let path: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "wend-country-"))
    path = join(directory, "nested", "country.mmdb")
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  describe("happy paths", () => {
    it("should save this month's file", async () => {
      const url = await downloadCountryDatabase(path, { download: createArchive, now: NOW })

      expect(url).toBe(JANUARY_URL)
      expect(await Bun.file(path).bytes()).toEqual(await Bun.file(FIXTURE_PATH).bytes())
    })

    it("should fall back to last month, across a year boundary", async () => {
      const requested: string[] = []

      const url = await downloadCountryDatabase(path, {
        now: NOW,
        download: async requestedUrl => {
          requested.push(requestedUrl)

          return requestedUrl === DECEMBER_URL
            ? createArchive()
            : new Response(null, { status: 404 })
        },
      })

      expect(url).toBe(DECEMBER_URL)
      expect(requested).toEqual([JANUARY_URL, DECEMBER_URL])
    })
  })

  describe("sad paths", () => {
    it("should throw when neither month exists", async () => {
      function download() {
        return Promise.resolve(new Response(null, { status: 404 }))
      }

      const error = await downloadCountryDatabase(path, { download, now: NOW }).catch(
        (caught: unknown) => caught,
      )

      expect(String(error)).toContain("Could not download the country database")
    })

    it("should keep the working file when the download is not a database", async () => {
      await downloadCountryDatabase(path, { download: createArchive, now: NOW })

      function download() {
        return Promise.resolve(new Response(Bun.gzipSync("<html>Not a database")))
      }

      const error = await downloadCountryDatabase(path, { download, now: NOW }).catch(
        (caught: unknown) => caught,
      )

      expect(error).toBeInstanceOf(Error)
      expect(await Bun.file(path).bytes()).toEqual(await Bun.file(FIXTURE_PATH).bytes())
      expect(await readdir(join(directory, "nested"))).toEqual(["country.mmdb"])
    })
  })
})
