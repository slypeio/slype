import { defineKnipConfig } from "@underpin/config/knip"

export default defineKnipConfig({
  // Its `./*` export makes every file an entry point, which knip would otherwise skip.
  internalPackages: ["packages/core"],
})
