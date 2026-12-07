import { defineConfig } from "@underpin/checks"

// `binary: true` makes a pattern check search binary files too, as `git grep` does without `-I`.
export default defineConfig({
  checks: {
    // No issue IDs, pull request numbers or agent markers in comments.
    comments: {
      prefixes: ["WND", "SLY"],
      exclude: ["**/*.gen.ts"],
      binary: true,
    },
    // Every figure and date goes through `lib/dates.ts` or `lib/stats.ts`. `time-zone.ts` prints
    // nothing: it only checks zone names.
    intl: {
      paths: ["apps/api/src", "apps/api/scripts", "apps/web/src", "packages/*/src/**"],
      exclude: [
        "apps/web/src/lib/dates.ts",
        "apps/web/src/lib/stats.ts",
        "packages/core/src/time-zone.ts",
      ],
      binary: true,
    },
    // Every colour comes from the `@underpin/ui` tokens.
    colors: {
      paths: [
        "apps/api/src",
        "apps/web/src",
        "apps/web/index.html",
        "apps/www/src",
        "packages/core/src",
      ],
      // `app.css` and the site's `styles.css` define the brand accent that the `@underpin/ui` brand
      // tokens read.
      exclude: ["**/*.test.ts", "**/*.gen.ts", "apps/web/src/app.css", "apps/www/src/styles.css"],
      binary: true,
    },
    // The dashboard loads nothing from a third-party host.
    hosts: {
      paths: ["apps/web/src", "apps/web/index.html"],
      exclude: ["**/*.test.ts", "**/*.gen.ts"],
      allow: [
        String.raw`placeholder="https?://[^"]*"`,
        String.raw`href="https?://[^"]*"`,
        String.raw`\.invalid"`,
      ],
      binary: true,
    },
    // A `get*` function always returns a value, and a `find*` function may not.
    names: {
      exclude: ["**/*.e2e.ts", "**/*.e2e.tsx"],
    },
  },
})
