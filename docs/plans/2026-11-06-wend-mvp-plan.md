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

- **Dev processes**: `apps/api` runs Hono on `API_PORT` (6771) and `apps/web` runs Vite on `APP_PORT` (6773). Vite proxies `/api`. The root `dev` script runs both through Turbo.
- **Production**: one Bun server serves the built dashboard, the API and redirects. The dashboard host goes to the app, and every other host goes to the redirect handler.
- **Packages**: `packages/redirect`, `packages/database` and `packages/core` are the shared packages. Add others only when a second consumer exists.
- **Highseat**: copy patterns, and check each one against the self-hosting rules in `AGENTS.md`.

## `@dirstack/ui` for now

The MVP links `~/sites/highseat/packages/ui` locally, because 2.0 is not on npm yet. HS-328 tracks publishing it.

- A `postinstall` script creates the link in `apps/web` in each worktree.
- Vite needs `resolve.dedupe` for `react`, `react-dom` and `@base-ui/react`.
- To update, run `git pull` and `bun install` in `~/sites/highseat`.
- UI fixes go in Highseat, never through the link from a Wend branch.

The dashboard can't build in CI or Docker until HS-328 ships. WND-13 tests the API and redirects first, and WND-15 is blocked by HS-328.

## Autonomous run

A coordinator thread in the Wend T3 project works through the waves without waiting for Piotr. It starts one child agent per issue, each in its own worktree, and runs at most 4 at once. It starts each issue as soon as its blockers merge.

Each issue follows these steps:

1. The child uses the issue's `gitBranchName`, implements the issue, runs the verification checklist and opens a draft pull request with `Fixes WND-N`.
2. The coordinator starts a separate review child, which sees the diff and the issue but not the first child's reasoning.
3. The coordinator fixes small findings or sends larger ones back to a child.
4. The coordinator marks the pull request ready, waits for CI, squash merges it and starts whatever that unblocks.

### What stops an issue

A blocked issue stops, and the coordinator keeps going on everything else. It posts a Linear comment on the issue stating what is blocked and what Piotr must do. It stops completely only when nothing unblocked remains.

An issue is blocked when it needs one of these:

- A decision that changes the design doc's scope, data model or pricing
- A credential that is not in the 1Password `Agents` vault
- Something only Piotr can do, such as [WND-14](https://linear.app/piotrkulpinski/issue/WND-14)
- A failure that two separate attempts did not fix

When a "Done when" needs something external, such as a real domain, the child finishes everything else and merges. The coordinator lists what remains in a comment and leaves the issue open.

### What agents never do alone

- Deploy to `ex44` or change anything on it. WND-15, WND-16 and WND-17 wait for Piotr
- Change DNS, buy anything, or cancel or edit anything on Dub. The Dub API is read-only for agents
- Edit `~/sites/highseat`, or run `git pull` or `bun install` there
- Change the repo's visibility or add a license
- Print a secret

## After the MVP

Three Linear projects wait in Backlog, and each needs slicing into issues before work starts: "Wend version 1 feature set", "Wend is public under AGPLv3" and "Wend Cloud takes its first payment".
