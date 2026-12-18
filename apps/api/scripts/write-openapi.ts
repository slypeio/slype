import { parseArgs } from "node:util"
import { getOpenApiDocument } from "../src/orpc/openapi"

const { positionals } = parseArgs({ allowPositionals: true })
const [path] = positionals

if (!path) {
  throw new Error("Pass the path to write the OpenAPI document to.")
}

await Bun.write(path, `${JSON.stringify(await getOpenApiDocument(), null, 2)}\n`)
