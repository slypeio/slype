import { PrismaPg } from "@prisma/adapter-pg"
import { PrismaClient } from "./.generated/client/client"

export { Prisma, PrismaClient } from "./.generated/client/client"
export * from "./.generated/client/enums"
export type * from "./.generated/client/models"
export * from "./lookup"

export function createClient(connectionString: string) {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5000 }),
  })
}
