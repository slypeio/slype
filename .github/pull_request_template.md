## What this changes

<!-- What the change does and why. Link the issue it fixes, such as "Fixes #12". -->

## How you checked it

<!-- The commands you ran and what you clicked through. CONTRIBUTING.md lists the checks. -->

- [ ] `bun run check-types`, `bunx oxlint --deny-warnings .` and `bunx oxfmt --check .` pass
- [ ] `bun run lint:checks`, `lint:components` and `lint:knip` pass
- [ ] `bun run test` passes with Postgres running, and the skip count is 0
- [ ] The change keeps the rules in CONTRIBUTING.md, such as self-hosting with only `DATABASE_URL`
