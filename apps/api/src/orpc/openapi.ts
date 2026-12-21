import { OpenAPIGenerator } from "@orpc/openapi"
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4"
import { tagOperations } from "@underpin/mcp/orpc"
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
  // The generator gives void responses a JSON body. A 204 never sends one.
  for (const path of Object.values(spec.paths ?? {})) {
    const responses = path?.delete?.responses
    if (responses?.[204]) {
      responses[204] = { description: "No content." }
    }
  }
  return tagOperations(spec, restRouter)
}

export function getOpenApiDocument() {
  document ??= generateDocument()
  return document
}
