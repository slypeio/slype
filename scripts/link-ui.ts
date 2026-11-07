// Links `@dirstack/ui` from a Highseat checkout, because version 2.0 is not on npm yet. A machine
// without that checkout, such as CI or a Docker build, skips the link. Only the dashboard needs it.
import { existsSync, lstatSync, mkdirSync, rmSync, symlinkSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

const SOURCE = join(homedir(), "sites/highseat/packages/ui")
const LINK = join(import.meta.dir, "../apps/web/node_modules/@dirstack/ui")

function removeLink() {
  // `lstat` also sees a link whose target is gone, which `existsSync` reports as missing.
  if (lstatSync(LINK, { throwIfNoEntry: false })) {
    rmSync(LINK, { recursive: true, force: true })
  }
}

removeLink()

if (existsSync(SOURCE)) {
  mkdirSync(dirname(LINK), { recursive: true })
  symlinkSync(SOURCE, LINK, "dir")
  console.log(`Linked @dirstack/ui from ${SOURCE}`)
} else {
  console.warn(
    `Skipped the @dirstack/ui link: ${SOURCE} does not exist. The dashboard won't build.`,
  )
}
