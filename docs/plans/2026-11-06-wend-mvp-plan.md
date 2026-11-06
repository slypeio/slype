# Wend MVP plan

Goal: build the self-hosted MVP locally, run it on `ex44` and move 342 links on 4 domains off Dub. The [design doc](2026-11-06-wend-design.md) holds the product decisions. Linear holds each issue's detail and "Done when". This file holds the order and the technical choices that span issues.

Linear: team `WND`, project "Self-hosted Wend replaces Dub", initiative "Launch Wend".

## Build order

Each wave starts when its blockers merge. Issues in a wave run in parallel, one T3 thread and one worktree each.

| Wave | Issues | Parallel threads |
|---|---|---|
| 1. Base | WND-1, then WND-2 | 1 |
| 2. Contracts | WND-3 auth, WND-4 redirect handler | 2 |
| 3. Services | WND-5 links, WND-6 domains, WND-7 stats, WND-9 dashboard shell | 4 |
| 4. Screens and tools | WND-8 Dub importer, WND-10 link screens, WND-11 settings, WND-12 stats screens, WND-13 Docker | 4 at most |
| 5. Dogfood | WND-15 deploy, WND-16 first domain, WND-17 remaining domains | 1 |

WND-14 is Piotr's. It can happen any time before WND-16.

Waves 1 and 2 stay small on purpose. Parallel threads collide until the schema and interfaces exist.

## Technical choices

- **Dev processes**: `apps/app` runs Hono on `API_PORT` (6771) and Vite on `APP_PORT` (6773). Vite proxies `/api`.
- **Production**: one Bun server serves the built dashboard, the API and redirects. The dashboard host goes to the app, and every other host goes to the redirect handler.
- **Packages**: `packages/redirect` and `packages/database` are the first shared packages. Add others only when a second consumer exists.
- **Highseat**: copy patterns, and check each one against the self-hosting rules in `AGENTS.md`.

## `@dirstack/ui` for now

The MVP links `~/sites/highseat/packages/ui` locally, because 2.0 is not on npm yet. HS-328 tracks publishing it.

- A `postinstall` script creates the link in each worktree.
- Vite needs `resolve.dedupe` for `react`, `react-dom` and `@base-ui/react`.
- To update, run `git pull` and `bun install` in `~/sites/highseat`.
- UI fixes go in Highseat, never through the link from a Wend branch.

The dashboard can't build in CI or Docker until HS-328 ships. WND-13 tests the API and redirects first, and WND-15 is blocked by HS-328.

## Running a thread

Start each thread in the Wend T3 project with a worktree and this prompt:

```
Read AGENTS.md and docs/plans/2026-11-06-wend-mvp-plan.md, then implement WND-N.
```

Each thread uses the issue's `gitBranchName`, opens a draft pull request with `Fixes WND-N`, and runs the verification checklist. Piotr reviews it with `/code-review` and marks it ready.

## After the MVP

Three Linear projects wait in Backlog, and each needs slicing into issues before work starts: "Wend version 1 feature set", "Wend is public under AGPLv3" and "Wend Cloud takes its first payment".
