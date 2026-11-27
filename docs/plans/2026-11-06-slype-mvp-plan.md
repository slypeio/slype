# Slype MVP plan

Goal: build the MVP locally, run the cloud version on `ex44` and move 342 links on 4 domains off Dub. The [design doc](2026-11-06-slype-design.md) holds the product decisions. Linear holds each issue's detail and "Done when". This file holds the order and the technical choices that span issues.

Linear: team `SLY`, project "Self-hosted Slype replaces Dub", initiative "Launch Slype".

## Build order

Each wave starts when its blockers merge. Issues in a wave run in parallel, one T3 thread and one worktree each.

| Wave | Issues | Parallel threads |
|---|---|---|
| 1. Base | SLY-1, then SLY-2 | 1 |
| 2. Contracts | SLY-3 auth, SLY-4 redirect handler | 2 |
| 3. Services | SLY-5 links, SLY-6 domains, SLY-7 stats, SLY-9 dashboard shell | 4 |
| 4. Screens and tools | SLY-8 Dub importer, SLY-10 link screens, SLY-11 settings, SLY-12 stats screens, SLY-13 Docker | 4 at most |
| 5. Dogfood | SLY-15 deploy, SLY-16 first domain, SLY-17 remaining domains | 1 |

SLY-14 is Piotr's. It can happen any time before SLY-16.

Waves 1 and 2 stay small on purpose. Parallel threads collide until the schema and interfaces exist.

## Technical choices

- **Dev processes**: `apps/api` runs Hono on `API_PORT` (6771) and `apps/web` runs Vite on `APP_PORT` (6773). Vite proxies `/api`. The root `dev` script runs both through Turbo.
- **First deploy**: the cloud version. `ex44` runs the app and dashboard at `app.slype.io`, and the `apps/edge` Worker on Cloudflare serves every short-link hostname, including `slype.link`. SLY-15 creates the Cloudflare resources that [`docs/cloud-edge.md`](../cloud-edge.md) lists. Self-hosting is tested on a separate server.
- **Production**: one Bun server serves the built dashboard, the API and redirects. The dashboard host goes to the app, and every other host goes to the redirect handler.
- **Packages**: `packages/redirect`, `packages/database` and `packages/core` are the shared packages. Add others only when a second consumer exists.
- **Highseat**: copy patterns, and check each one against the self-hosting rules in `AGENTS.md`.

## `@underpin/ui`

`apps/web` installs `@underpin/ui` from npm like any other dependency. UI fixes go in Highseat's `packages/ui` and reach Slype in a new release.

## Autonomous run

A coordinator thread in the Slype T3 project works through the waves without waiting for Piotr. It starts one child agent per issue, each in its own worktree, and runs at most 4 at once. It starts each issue as soon as its blockers merge.

Each issue follows these steps:

1. The child uses the issue's `gitBranchName`, implements the issue, runs the verification checklist and opens a draft pull request with `Fixes SLY-N`.
2. The coordinator starts a separate review child, which sees the diff and the issue but not the first child's reasoning.
3. The coordinator fixes small findings or sends larger ones back to a child.
4. The coordinator marks the pull request ready, waits for CI, squash merges it and starts whatever that unblocks.

### What stops an issue

A blocked issue stops, and the coordinator keeps going on everything else. It posts a Linear comment on the issue stating what is blocked and what Piotr must do. It stops completely only when nothing unblocked remains.

An issue is blocked when it needs one of these:

- A decision that changes the design doc's scope, data model or pricing
- A credential that is not in the 1Password `Agents` vault
- Something only Piotr can do, such as [SLY-14](https://linear.app/piotrkulpinski/issue/SLY-14)
- A failure that two separate attempts did not fix

When a "Done when" needs something external, such as a real domain, the child finishes everything else and merges. The coordinator lists what remains in a comment and leaves the issue open.

### What agents never do alone

- Deploy to `ex44` or change anything on it. SLY-15, SLY-16 and SLY-17 wait for Piotr
- Change DNS, buy anything, or cancel or edit anything on Dub. The Dub API is read-only for agents
- Edit `~/sites/highseat`, or run `git pull` or `bun install` there
- Change the repo's visibility or add a license
- Print a secret

## After the MVP

Three Linear projects wait in Backlog, and each needs slicing into issues before work starts: "Slype version 1 feature set", "Slype is public under AGPLv3" and "Slype Cloud takes its first payment".
