// Type checks the dashboard screens. They import the linked `@dirstack/ui`, which exists only on a
// machine with a Highseat checkout, so CI skips them and says so.
import { existsSync } from "node:fs"
import { join } from "node:path"

const APP_DIRECTORY = join(import.meta.dir, "..")

if (existsSync(join(APP_DIRECTORY, "node_modules/@dirstack/ui/package.json"))) {
  const { exitCode } = Bun.spawnSync(["tsc", "--noEmit", "-p", "src/web"], {
    cwd: APP_DIRECTORY,
    stdio: ["inherit", "inherit", "inherit"],
  })

  process.exit(exitCode)
}

console.warn("Skipped the dashboard type check: @dirstack/ui is not linked.")
