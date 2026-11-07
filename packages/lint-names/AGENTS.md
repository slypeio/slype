# packages/lint-names: agent guidelines

`bun run lint:names` runs `src/check.ts`. It checks that a `get*` function always returns a value and a `find*` function may return `undefined` or `null`, against each function's real return type. Test files are skipped.

TypeScript 7 has no JavaScript API, so the check runs on the TypeScript 5 compiler API, installed here under its own name. It reads the `tsconfig.json` of every app and package, and `scripts/tsconfig.json`. It reads `apps/web/src/tsconfig.json` only when the `@dirstack/ui` link exists, because without it every type from that package is an error type, which the check skips. A new app or package needs a `tsconfig.json` at its root to be checked.
