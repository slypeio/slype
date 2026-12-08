import baseConfig from "@underpin/config/oxlint-tanstack"
import { defineConfig } from "oxlint"

// The base config's rule, repeated because setting the rule replaces its options.
const RELATIVE_IMPORTS = ["./**", "../**"]

// Every number and date formatter lives in `apps/web/src/lib/dates.ts` or
// `apps/web/src/lib/stats.ts`, so the dashboard formats each figure one way. The `intl` check in
// `underpin.config.ts` keeps `Intl` there too.
const UTILS_FORMATTERS = {
  name: "@underpin/utils",
  importNames: [
    "formatCurrency",
    "formatDate",
    "formatDateRange",
    "formatDateTime",
    "formatNumber",
    "formatTime",
  ],
  message: "Format figures and dates through ~/lib/stats or ~/lib/dates",
}

// The dashboard talks to the API through oRPC, so it reads only the router's types. A value
// import would pull server code into the browser bundle.
const API_TYPES_ONLY = {
  name: "api/orpc",
  allowTypeImports: true,
  message: "Import only types from the API: the dashboard reaches it through oRPC",
}

// `@slype/core` sits below every other package and ships to the browser, so it imports no
// workspace package and no server API.
const CORE_IMPORTS = {
  group: ["@slype/*", "node:*", "bun", "../**"],
  message: "@slype/core holds shared rules and schemas only, with no server or workspace imports",
}

export default defineConfig({
  extends: [baseConfig],
  // The base config's plugins plus `unicorn` and `node`. Listing plugins replaces the inherited set.
  plugins: ["react", "unicorn", "typescript", "oxc", "import", "jsx-a11y", "node"],
  // `ignorePatterns` is not inherited through `extends`, so it is repeated here.
  ignorePatterns: ["**/*.gen.ts", "**/.generated/**"],
  // Type-aware rules catch promises that plain syntax rules cannot see.
  options: { typeAware: true },
  rules: {
    curly: ["error", "all"],
    "typescript/restrict-template-expressions": "error",
    // A fire-and-forget promise is written `void promise`, so a dropped `await` shows up.
    "typescript/no-floating-promises": "error",
    "typescript/await-thenable": "error",
    "typescript/no-redundant-type-constituents": "error",
    // A `<button>` without a `type` submits the form it sits in.
    "react/button-has-type": "error",
    // A cycle makes import order decide which module sees the other half-initialised.
    "import/no-cycle": "error",
    // Configuration is read once, in a package's env.ts.
    "node/no-process-env": "error",
    "typescript/prefer-nullish-coalescing": "error",
    // A missing value is narrowed or thrown on with a message, never asserted away.
    "typescript/no-non-null-assertion": "error",
    // A function typed `| undefined` ends in a bare `return`.
    "unicorn/no-useless-undefined": [
      "error",
      { checkArguments: false, checkArrowFunctionBody: false },
    ],
    "no-restricted-imports": [
      "error",
      { paths: [UTILS_FORMATTERS, API_TYPES_ONLY], patterns: RELATIVE_IMPORTS },
    ],
    "id-denylist": ["error", "err", "res", "req", "ctx", "opts", "prev", "idx", "evt", "cb"],
  },
  overrides: [
    {
      // The formatter homes.
      files: ["apps/web/src/lib/dates.ts", "apps/web/src/lib/stats.ts"],
      rules: {
        "no-restricted-imports": ["error", { paths: [API_TYPES_ONLY], patterns: RELATIVE_IMPORTS }],
      },
    },
    {
      // The env modules read `process.env`, and a config file reads it before they load.
      files: ["**/env.ts", "**/country-env.ts", "**/*.config.ts"],
      rules: { "node/no-process-env": "off" },
    },
    {
      // Cloudflare runs the Worker's default export.
      files: ["apps/edge/src/index.ts", "apps/www/src/worker.ts"],
      rules: { "import/no-default-export": "off" },
    },
    {
      // Only the dashboard has the `~/*` alias, so the packages use relative imports.
      files: ["packages/**"],
      rules: { "no-restricted-imports": "off" },
    },
    {
      files: ["packages/core/**"],
      rules: { "no-restricted-imports": ["error", { patterns: [CORE_IMPORTS] }] },
    },
    {
      // The API uses relative imports too, so the dashboard can type check the router it imports.
      // The Worker has no alias either.
      files: ["apps/api/**", "apps/edge/**"],
      rules: { "no-restricted-imports": ["error", { paths: [UTILS_FORMATTERS] }] },
    },
  ],
})
