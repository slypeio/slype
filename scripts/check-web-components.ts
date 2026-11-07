import { Glob } from "bun"

/**
 * Checks where the dashboard's components live and what their files export.
 *
 * `src/web/components/<area>/` holds one screen area's components. A component two areas share
 * sits in `components/` itself, and everything that is not a component sits in `lib/`. CI type
 * checks `lib/` without the linked `@dirstack/ui`, so `lib/` imports no component and nothing
 * from `@dirstack/ui`. A file that breaks this still builds, and the next file copies its
 * import, so the check fails on:
 *
 * - an import of `~/web/components/<area>/` from a different area, from `components/` itself,
 *   or from `lib/` (routes compose areas and may import any of them),
 * - an import of a component or of `@dirstack/ui` from `lib/`,
 * - a `.tsx` component file exporting anything but a component or a type,
 * - a `.ts` file in `components/` that does not import `@dirstack/ui`, since it could live in
 *   `lib/`,
 * - a `lib/` file exporting a component.
 */

const ROOT = "apps/app/src/web"
const COMPONENT_IMPORT = /from "~\/web\/components\/([^"]+)"/g
const UI_IMPORT = /from "@dirstack\/ui[/"]/
const AREA_IMPORT = /^([a-z-]+)\//

/** Exports a component file may hold beside its components, with the reason they stay there. */
const ALLOWED_EXPORTS: Record<string, string[]> = {
  // A route preloads the chart through the same dynamic import the lazy component uses.
  "components/stats/time-series-chart.tsx": ["loadChart"],
}

// A component is a function named in PascalCase, or a constant a factory returns one into (the
// icon registry). SCREAMING_SNAKE is a constant, not a component.
const EXPORT = /^export (?:(?:async )?function|const|let|var|class|enum) ([A-Za-z0-9_]+)/
const COMPONENT = /^[A-Z](?=.*[a-z])[A-Za-z0-9]*$/
const OTHER_EXPORT = /^export (?:default|\{|\*)/

function isComponentFile(path: string) {
  return path.startsWith("components/") && path.endsWith(".tsx")
}

/** The area a component file belongs to, or `""` for one in `components/` itself. */
function findArea(path: string) {
  const [folder, area, rest] = path.split("/")
  if (folder !== "components") {
    return
  }
  return rest ? area : ""
}

const failures: string[] = []
let fileCount = 0

for await (const path of new Glob("**/*.{ts,tsx}").scan(ROOT)) {
  if (path.endsWith(".gen.ts") || /\.test\.tsx?$/.test(path)) {
    continue
  }
  fileCount++

  const source = await Bun.file(`${ROOT}/${path}`).text()
  const inLib = path.startsWith("lib/")
  const area = findArea(path)

  if (area !== undefined && !isComponentFile(path) && !UI_IMPORT.test(source)) {
    failures.push(`${path}: a .ts file in components/ uses no @dirstack/ui; move it to lib/`)
  }

  source.split("\n").forEach((line, index) => {
    const at = `${path}:${index + 1}`

    if (inLib && UI_IMPORT.test(line)) {
      failures.push(`${at}: lib/ imports @dirstack/ui, which CI cannot type check`)
    }

    for (const [, target = ""] of line.matchAll(COMPONENT_IMPORT)) {
      const targetArea = target.match(AREA_IMPORT)?.[1]

      if (inLib) {
        failures.push(`${at}: lib/ imports the component ~/web/components/${target}`)
      } else if (targetArea && area !== undefined && area !== targetArea) {
        failures.push(
          `${at}: ~/web/components/${targetArea}/ is imported from outside its area; move the shared file up to components/`,
        )
      }
    }

    const name = line.match(EXPORT)?.[1]
    const isAllowed = name !== undefined && ALLOWED_EXPORTS[path]?.includes(name)

    if (
      isComponentFile(path) &&
      !isAllowed &&
      (OTHER_EXPORT.test(line) || (name && !COMPONENT.test(name)))
    ) {
      failures.push(`${at}: a component file exports ${name ?? "a non-component"}; move it to lib/`)
    }

    if (inLib && name && COMPONENT.test(name) && line.includes("function")) {
      failures.push(`${at}: lib/ exports the component ${name}; move it to components/`)
    }
  })
}

for (const failure of failures) {
  console.error(failure)
}

if (failures.length > 0) {
  console.error(`\nThe component layout in AGENTS.md: ${failures.length} to fix.`)
  process.exit(1)
}

console.log(`lint:components: ${fileCount} files checked.`)
