# Slype: agent guidelines

Slype is an open source link shortener with self-hosting as the first-class option and a paid cloud version. Self-hosting is one Docker container plus Postgres. The approved design is the [Slype design](https://linear.app/piotrkulpinski/document/slype-design-cb93bff5d5b6) document in Linear. Read it before you change scope, the data model or the redirect path. The build order is in the [Slype MVP plan](https://linear.app/piotrkulpinski/document/slype-mvp-plan-9564d201f5b9). Both stay out of the repo, so contributors read only `README.md`, `CONTRIBUTING.md` and the `AGENTS.md` files.

The repo is private for now and will become public under AGPLv3. Write every file as if it were public already.

## Rules that protect the product

- **Self-hosting is the default.** A fresh install needs only `DATABASE_URL` and the app's own secrets. A missing Stripe, Cloudflare or Google variable turns that feature off. It is never a boot error.
- **Cloudflare stays in `apps/edge`.** `packages/redirect`, `apps/api` and `apps/web` import nothing from Cloudflare. Cloud differences go behind the three interfaces in the design: link lookup, click storage and domain setup.
- **Every feature is open.** Cloud sells hosting only, so no feature is gated behind a cloud-only code path. Plan limits apply to cloud workspaces and never to self-hosted ones.
- **Redirects use 302.** Browsers cache 301. Blocked links return 410 with no link to the destination.
- **Clicks never delay a redirect.** Record the click after the response.
- **Never store raw IP addresses.** Use the IP for the country lookup, then drop it.
- **Copy no code from Dub.** The importer only needs Dub's API format.
- **Check code copied from Highseat.** Highseat is hosted-only and treats missing billing variables as a boot error. Copied code also becomes public under AGPLv3, so copy patterns rather than Highseat product code.

## Workflow

- **Backlog**: Linear team: `SLY`. Public visitors report bugs and ideas as GitHub issues, and Piotr moves the ones we take on into Linear. Agents never create a GitHub issue. Load the global `linear-issues` skill before you file, edit or plan an issue.
- **Public docs**: `README.md`, `CONTRIBUTING.md` and `SECURITY.md` are for people. When a rule in this file changes, update `CONTRIBUTING.md` in the same change if it repeats that rule.
- **Area labels**: `area:api`, `area:web` and `area:infra`. A type label (`feature`, `bug`, `tech-debt` or `design`) goes on every issue.
- **Branches**: use the issue's `gitBranchName` from Linear.
- **Pull requests**: open each one as a draft with `gh pr create --draft`. Put `Fixes SLY-N` in the body, as a bare ID.
- **Commits**: follow the global `commits` skill.
- **Writing**: follow the global `writing-style` skill. No em dashes anywhere, including comments and commit messages.
- **Direction changes**: update the design doc in Linear when the change merges.

## Stack

Turborepo and Bun workspaces (never npm), Hono, oRPC, Prisma, `better-auth`, Postgres, React and `@underpin/ui`, installed from npm. Its source lives in Highseat's `packages/ui`, so make UI fixes there. Linting and formatting use Oxlint with the `@underpin/config/oxlint-tanstack` preset, and Oxfmt. The repo checks run on `@underpin/checks`, and Knip and the TypeScript settings start from `@underpin/config` presets. CI calls Underpin's shared `quality.yml` workflow, pinned to a commit. Tests use `bun test --isolate`, which gives each test file a fresh global, so no test can rely on state another file left behind. Dependencies use caret ranges. Keep Prisma on 7.x, because npm's `latest` tag points at an 8.0 release candidate.

## Project structure

```
apps/api            Bun server: the API, auth and redirects. The Docker image, which also serves the dashboard
apps/web            React dashboard, served by Vite in development and by apps/api in the image
apps/edge           Cloudflare Worker, deployed only for cloud
packages/core       Schemas and role rules that the API and the dashboard share
packages/database   Prisma schema, migrations and client
packages/redirect   Shared redirect handler with no Cloudflare imports
packages/tsconfig   Shared TypeScript config, which extends @underpin/config
scripts             Repo scripts, such as the `lint:components` check
```

The dashboard talks to the API only through oRPC. It imports types from `api/orpc` and schemas from `@slype/core`, and never server code. Oxlint enforces both.

## Agent docs by area

Read the file for the area you work in.

- [`apps/api/AGENTS.md`](apps/api/AGENTS.md): file layout, auth and workspaces, the REST API, clicks and stats, custom domains, favicons, the Dub importer and the Docker image
- [`apps/edge/AGENTS.md`](apps/edge/AGENTS.md): the cloud Worker, its config and its Miniflare tests
- [`apps/web/AGENTS.md`](apps/web/AGENTS.md): file layout, component rules, formatting, routes and queries, and the type check without the UI link
- [`packages/core/AGENTS.md`](packages/core/AGENTS.md): what may live in the shared package
- [`packages/database/AGENTS.md`](packages/database/AGENTS.md): migrations, `citext` and test databases
- [`packages/redirect/AGENTS.md`](packages/redirect/AGENTS.md): the handler, its entry points and the adapters
- [`packages/tsconfig/AGENTS.md`](packages/tsconfig/AGENTS.md): the shared compiler settings

## Running the app

Start dev servers with `devport run`, not `bun run dev`, and print this checkout's URLs with `devport`. Each worktree gets its own ports. Check whether the URL already answers before you start a server, and stop only what you started. The root `dev` script runs each app's `dev` task through Turbo: `apps/api` runs Hono on `API_PORT` and `apps/web` runs Vite on `APP_PORT`, which proxies `/api` to the API. Both read the root `.env`.

Docker Compose must pin `name: slype`, so every worktree shares one Postgres. `bun run docker:down` and `docker:restart` therefore stop it for every worktree, so prefer `docker:up`, `docker:ps` and `docker:logs`. Never bind mount a path from the repo directory: deleting that worktree breaks the container.

`docker compose up -d` starts Postgres on `127.0.0.1:6770`. Copy `.env.example` to `.env` to point the apps at it.

## Environment

Each package reads `process.env` only in its `env.ts`, through `@t3-oss/env-core` and a Zod schema, and the `node/no-process-env` lint rule enforces that. A config file may read it too. Every variable other than the app's own secrets is optional or has a default, and a new integration's variables must be optional too: a missing one turns its feature off. An empty variable counts as unset, because Compose passes an unset one as an empty string. The API's variables are listed in `apps/api/AGENTS.md`.

## Code rules

CI checks each of these rules, so a change that breaks one fails there. `bun run lint:checks` runs the `@underpin/checks` CLI, which reads `underpin.config.ts`: it holds the names, comments, intl, hosts and colours checks.

- **Names**: a `get*` function always returns a value, and a `find*` function may return `undefined` or `null`. The `names` check reads each function's return type with the TypeScript 5 compiler API. Test and `*.e2e.ts` files are skipped. It reads the `tsconfig.json` of every app and package, so a new one needs a `tsconfig.json` at its root to be checked.
- **Colours**: every colour comes from the `@underpin/ui` tokens. The `colors` check fails on a colour literal in `apps/api/src`, `apps/web` or `packages/core/src`. The one exception is `apps/web/src/app.css`, which sets the product's brand accent through the `@underpin/ui` brand tokens.
- **Comments**: no issue IDs, pull request numbers or agent markers. The `comments` check fails on them.
- **Unused code**: no unused file, export or dependency. An export that nothing else imports loses its `export`. `bun run lint:knip` checks this, and `knip.config.ts` lists each exception with its reason.
- **Imports**: `apps/web` uses the `~/*` alias for its own files. `apps/api` and the packages use relative imports, so the dashboard can type check the router it imports.
- **Dashboard rules**: the `intl` and `hosts` checks and `lint:components` guard the dashboard. `apps/web/AGENTS.md` explains each.

## Verification checklist

Run these before you open a pull request. CI runs steps 1 to 6 and step 10.

1. `bun install --frozen-lockfile`
2. `bun run check-types`
3. `bunx oxlint --deny-warnings .`
4. `bunx oxfmt --check .`
5. `bun run lint:checks`, `lint:components` and `lint:knip`. The pattern checks in `lint:checks` run `git grep`, so they read only tracked files: `git add` a new file first.
6. `cp .env.example .env` if the worktree has no `.env`, `docker compose up -d`, then `bun run test`. Without `.env` the database tests skip, the run still exits 0, and it prints a warning. Read the skip count.
7. `devport run`, then confirm both processes start.
8. `curl <api URL>/api/health` and `curl <app URL>/api/health`, using the URLs from `devport`. Both return `{"status":"ok"}`. The second request goes through the Vite proxy. The main checkout uses ports 6771 and 6773.
9. Stop the server with Ctrl+C, or send `SIGTERM` to the `devport` process by its exact PID. Confirm nothing still listens on those ports.
10. `bun run test:docker` if the change touches the image, the entrypoint or shutdown. CI runs this in its `docker` job.
