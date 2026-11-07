import { existsSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import ts from "lint-names-typescript"

/**
 * Checks the naming rule for lookups against each function's real return type: a `get*`
 * function always returns a value, and a `find*` function may return `undefined` or `null`.
 * It reads every named function declaration and every function assigned to a variable, in the
 * sources of each app and package, test files excluded.
 *
 * TypeScript 7 has no JavaScript API and an oxlint plugin cannot read types, so the check runs
 * on the TypeScript 5 compiler API, installed in this package under its own name.
 */

interface Problem {
  file: string
  line: number
  message: string
}

const ROOT = join(import.meta.dir, "../../..")

const PROJECTS = ["apps/*/tsconfig.json", "packages/*/tsconfig.json", "scripts/tsconfig.json"]

// The dashboard screens import the linked `@dirstack/ui`. Without the link every type they read
// from it is an error type, which the check skips, so they are checked only where it exists.
const WEB_PROJECT = "apps/web/src/tsconfig.json"
const UI_LINK = "apps/web/node_modules/@dirstack/ui/package.json"

const LOOKUP = /^(get|find)[A-Z]/

// A compound verb (`findOrCreateUser`) names a different action than the lookup.
const COMPOUND = /^(get|find)Or[A-Z]/

const NOTHING = ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void

function isTestFile(fileName: string) {
  return /\.(test|e2e)\.tsx?$/.test(fileName)
}

function findFunction(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && node.name && node.body) {
    return { name: node.name.text, declaration: node }
  }
  if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) {
    return
  }
  const { initializer } = node
  if (!ts.isArrowFunction(initializer) && !ts.isFunctionExpression(initializer)) {
    return
  }
  return { name: node.name.text, declaration: initializer }
}

// The resolved value of a promise, Prisma's own promise and query builders included.
function mayReturnNothing(checker: ts.TypeChecker, declaration: ts.SignatureDeclaration) {
  const signature = checker.getSignatureFromDeclaration(declaration)
  if (!signature) {
    return
  }
  const returned = checker.getReturnTypeOfSignature(signature)
  const type = checker.getAwaitedType(returned) ?? returned
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) {
    return
  }
  const parts = type.isUnion() ? type.types : [type]
  return parts.some(part => part.flags & NOTHING)
}

function checkProject(configPath: string, seen: Set<string>, problems: Problem[]) {
  const config = ts.readConfigFile(configPath, path => ts.sys.readFile(path))
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(configPath))
  const program = ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true })
  const checker = program.getTypeChecker()

  for (const source of program.getSourceFiles()) {
    const file = relative(ROOT, source.fileName)
    if (file.startsWith("..") || file.includes("node_modules") || source.isDeclarationFile) {
      continue
    }
    if (isTestFile(file) || seen.has(file)) {
      continue
    }
    seen.add(file)

    function visit(node: ts.Node) {
      const lookup = findFunction(node)
      if (lookup && LOOKUP.test(lookup.name) && !COMPOUND.test(lookup.name)) {
        const nothing = mayReturnNothing(checker, lookup.declaration)
        const isGet = lookup.name.startsWith("get")
        if (nothing !== undefined && nothing === isGet) {
          const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1
          const message = isGet
            ? `${lookup.name} may return undefined or null: name it find*`
            : `${lookup.name} always returns a value: name it get*`
          problems.push({ file, line, message })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
}

const seen = new Set<string>()
const problems: Problem[] = []
const projects = PROJECTS.flatMap(pattern => [...new Bun.Glob(pattern).scanSync({ cwd: ROOT })])

// The web project goes first, so its files are read with the types of the linked package.
if (existsSync(join(ROOT, UI_LINK))) {
  projects.unshift(WEB_PROJECT)
} else {
  console.warn("Skipped the dashboard screens: @dirstack/ui is not linked.")
}

for (const path of projects) {
  checkProject(join(ROOT, path), seen, problems)
}

for (const problem of problems) {
  console.error(`${problem.file}:${problem.line}  ${problem.message}`)
}

if (problems.length > 0) {
  console.error(`\nThe get/find naming rule in AGENTS.md: ${problems.length} to fix.`)
  process.exit(1)
}

console.log(`lint:names: ${seen.size} files checked, every get* and find* name matches its type.`)
