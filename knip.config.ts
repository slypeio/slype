import { defineKnipConfig } from "@underpin/config/knip"

export default defineKnipConfig({
  // Its `./*` export makes every file an entry point, which knip would otherwise skip.
  internalPackages: ["packages/core"],
  workspaces: {
    // The `underpin-checks` CLI loads its config, so nothing imports it.
    ".": { entry: ["underpin-checks.config.ts"] },
    // Imported by the generated Prisma client, which is gitignored.
    "packages/database": { ignoreDependencies: ["@prisma/client"] },
  },
})
