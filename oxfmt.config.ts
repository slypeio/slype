import baseConfig from "@underpin/config/oxfmt"
import { defineConfig } from "oxfmt"

export default defineConfig({
  ...baseConfig,
  ignorePatterns: [...baseConfig.ignorePatterns, "apps/api/openapi.json"],
})
