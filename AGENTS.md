# Wend: agent guidelines

Wend is an open source link shortener with self-hosting as the first-class option and a paid cloud version. Self-hosting is one Docker container plus Postgres. The approved design is in [`docs/plans/2026-11-06-wend-design.md`](docs/plans/2026-11-06-wend-design.md). Read it before you change scope, the data model or the redirect path. The build order is in [`docs/plans/2026-11-06-wend-mvp-plan.md`](docs/plans/2026-11-06-wend-mvp-plan.md).

The repo is private for now and will become public under AGPLv3. Write every file as if it were public already.

## Rules that protect the product

- **Self-hosting is the default.** A fresh install needs only `DATABASE_URL` and the app's own secrets. A missing Stripe, Cloudflare or Google variable turns that feature off. It is never a boot error.
- **Cloudflare stays in `apps/edge`.** `packages/redirect` and `apps/app` import nothing from Cloudflare. Cloud differences go behind the three interfaces in the design: link lookup, click storage and domain setup.
- **Every feature is open.** Cloud sells hosting only, so no feature is gated behind a cloud-only code path. Plan limits apply to cloud workspaces and never to self-hosted ones.
- **Redirects use 302.** Browsers cache 301. Blocked links return 410 with no link to the destination.
- **Clicks never delay a redirect.** Record the click after the response.
- **Never store raw IP addresses.** Use the IP for the country lookup, then drop it.
- **Copy no code from Dub.** The importer only needs Dub's API format.
- **Check code copied from Highseat.** Highseat is hosted-only and treats missing billing variables as a boot error. Copied code also becomes public under AGPLv3, so copy patterns rather than Highseat product code.

## Workflow

- **Backlog**: Linear team: `WND`. The repo has no GitHub issues, so never create one. Load the global `linear-issues` skill before you file, edit or plan an issue.
- **Area labels**: `area:api`, `area:web` and `area:infra`. A type label (`feature`, `bug`, `tech-debt` or `design`) goes on every issue.
- **Branches**: use the issue's `gitBranchName` from Linear.
- **Pull requests**: open each one as a draft with `gh pr create --draft`. Put `Fixes WND-N` in the body, as a bare ID.
- **Commits**: follow the global `commits` skill.
- **Writing**: follow the global `writing-style` skill. No em dashes anywhere, including comments and commit messages.
- **Direction changes**: update the design doc in the same change.

## Stack

Turborepo and Bun workspaces (never npm), Hono, oRPC, Prisma, `better-auth`, Postgres, React and `@dirstack/ui`. Never use `@dirstack/ui` 1.x from npm. Until 2.0 is published, the app links `~/sites/highseat/packages/ui` locally, as the MVP plan describes. Make UI fixes in Highseat. Linting and formatting use Oxlint and Oxfmt. Tests use `bun test`.

## Project structure

```
packages/redirect   Shared redirect handler with no Cloudflare imports
apps/app            Bun server, the only thing in the Docker image
apps/edge           Cloudflare Worker, deployed only for cloud
```

None of these exist yet. Phase 1 creates them.

## Running the app

Start dev servers with `devport run`, not `bun run dev`, and print this checkout's URLs with `devport`. Each worktree gets its own ports. Check whether the URL already answers before you start a server, and stop only what you started.

Docker Compose must pin `name: wend`, so every worktree shares one Postgres. Never bind mount a path from the repo directory: deleting that worktree breaks the container.
