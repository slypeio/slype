import { defineKnipConfig } from "@underpin/config/knip"

export default defineKnipConfig({
  // Its `./*` export makes every file an entry point, which knip would otherwise skip.
  internalPackages: ["packages/core"],
  workspaces: {
    // Imported by the generated Prisma client, which is gitignored.
    "packages/database": { ignoreDependencies: ["@prisma/client"] },
  },
})
