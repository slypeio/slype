import { OpenAPIGenerator } from "@orpc/openapi"
import { traverseContractProcedures } from "@orpc/server"
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4"
import { listOperations } from "@underpin/mcp/openapi"
import { restRouter } from "./index"

const generator = new OpenAPIGenerator({ schemaConverters: [new ZodToJsonSchemaConverter()] })
let document: ReturnType<typeof generator.generate> | undefined

async function generateDocument() {
  const spec = await generator.generate(restRouter, {
    info: { title: "Slype API", version: "1.0.0" },
    servers: [{ url: "/api/v1" }],
    components: { securitySchemes: { apiKey: { type: "http", scheme: "bearer" } } },
    security: [{ apiKey: [] }],
  })
  // MCP groups operations into tools by their router namespace (the tag) and leaf (`x-action`).
  const operations = new Map(
    listOperations(spec).map(({ operation }) => [operation.operationId, operation]),
  )
  traverseContractProcedures({ router: restRouter, path: [] }, ({ contract, path }) => {
    const operation = operations.get(contract["~orpc"].route.operationId)
    if (operation) {
      Object.assign(operation, { tags: path.slice(0, -1), "x-action": path.at(-1) })
    }
  })
  // The generator gives void responses a JSON body. A 204 never sends one.
  for (const path of Object.values(spec.paths ?? {})) {
    const responses = path?.delete?.responses
    if (responses?.[204]) {
      responses[204] = { description: "No content." }
    }
  }
  return spec
}

export function getOpenApiDocument() {
  document ??= generateDocument()
  return document
}
