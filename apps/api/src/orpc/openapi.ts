import { OpenAPIGenerator } from "@orpc/openapi"
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4"
import { IDEMPOTENCY_KEY, IDEMPOTENT_REPLAYED } from "@underpin/idempotency/http"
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
  for (const path of Object.values(spec.paths ?? {})) {
    const post = path?.post
    if (post?.operationId === "createLink" || post?.operationId === "createTag") {
      post.parameters ??= []
      post.parameters.push({
        in: "header",
        name: IDEMPOTENCY_KEY,
        required: false,
        schema: {
          type: "string",
          minLength: 1,
          maxLength: 255,
          description: `Reuse a unique key for retries within 24 hours. A replay returns ${IDEMPOTENT_REPLAYED}: true.`,
        },
      })
    }

    // The generator gives void responses a JSON body. A 204 never sends one.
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
