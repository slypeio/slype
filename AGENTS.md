# Slype: agent guidelines

Slype is an open source link shortener with self-hosting as the first-class option and a paid cloud version, Slype Cloud. Self-hosting is one Docker container plus Postgres. The repo is public under AGPLv3, so every file, comment and commit message is public.

A change to the scope, the data model or the redirect path starts with a GitHub issue that agrees on the approach. Agents never open a GitHub issue themselves: ask the person you work for to open it.

## Rules that protect the product

- **Self-hosting is the default.** A fresh install needs only `DATABASE_URL` and the app's own secrets. A missing Stripe, Cloudflare or Google variable turns that feature off. It is never a boot error.
- **Cloudflare stays in `apps/edge` and `apps/www`.** `packages/redirect`, `apps/api` and `apps/web` import nothing from Cloudflare. The Docker image carries neither app. Cloud differences go behind three interfaces: link lookup, click storage and domain setup. `packages/redirect/AGENTS.md` describes them.
- **Every feature is open.** Cloud sells hosting only, so no feature is gated behind a cloud-only code path. Plan limits apply to cloud workspaces and never to self-hosted ones.
- **Redirects use 302.** Browsers cache 301. Blocked links return 410 with no link to the destination.
- **Clicks never delay a redirect.** Record the click after the response.
- **Never store raw IP addresses.** Use the IP for the country lookup, then drop it.
- **The update check sends only an install id and the version.** It is the one request a self-hosted install makes on its own. `SLYPE_UPDATE_CHECK=off` or `DO_NOT_TRACK=1` stops it, and `docs/self-hosting.md` lists what it sends.
- **Copy no code from Dub.**

## Code Review Rules

These rules guide automated pull request reviews.

- Report a change that breaks a rule above as high severity, even when the tests pass. Look for a redirect that returns 301 or sets a cache header, a click recorded before the response is sent, a raw IP address that is stored or logged, a new field in the update check, and a Cloudflare import outside `apps/edge` and `apps/www`.
- Report a new environment variable that is required or that stops the app from booting when it is missing. Only `DATABASE_URL` and the app's own secrets may be required.
- Skip formatting, lint, naming and unused code. CI checks those.

## Workflow

- **Public docs**: `README.md`, `CONTRIBUTING.md`, `SECURITY.md` and `docs/` are for people. When a rule in this file changes, update `CONTRIBUTING.md` in the same change if it repeats that rule.
- **Pull requests**: open each one as a draft with `gh pr create --draft`, and link the issue it fixes.
- **Commits**: [Conventional Commits](https://www.conventionalcommits.org), with a lowercase, imperative subject, such as `fix(redirect): return 410 for a blocked link`. The `commit-msg` hook checks it.
- **Writing**: plain, short sentences in docs, UI copy, comments and commit messages. No em dashes anywhere.

## Stack

Turborepo and Bun workspaces (never npm), Hono, oRPC, Prisma, `better-auth`, Postgres, React and `@underpin/ui`, installed from npm. Its source lives in [`underpinhq/underpin`](https://github.com/underpinhq/underpin), so a component fix goes there. Linting and formatting use Oxlint with the `@underpin/config/oxlint-tanstack` preset, and Oxfmt. The repo checks run on `@underpin/checks`, and Knip and the TypeScript settings start from `@underpin/config` presets. CI calls Underpin's shared `quality.yml` workflow, pinned to a commit. Tests use `bun test --parallel`, which runs the test files in parallel worker processes and gives each file a fresh global, so no test can rely on state another file left behind or on the order of the tests. Run `bun test --parallel --randomize` to check that order. Wait for a background write through a `waitUntil` callback, never with a fixed sleep. Dependencies use caret ranges. Keep Prisma on 7.x, because npm's `latest` tag points at an 8.0 release candidate.

## Project structure

```
apps/api            Bun server: the API, auth and redirects. The Docker image, which also serves the dashboard
apps/web            React dashboard, served by Vite in development and by apps/api in the image
apps/edge           Cloudflare Worker, deployed only for cloud
apps/www            The slype.io marketing site: TanStack Start, prerendered and served by a Cloudflare Worker
packages/core       Schemas and role rules that the API and the dashboard share
packages/database   Prisma schema, migrations and client
packages/redirect   Shared redirect handler with no Cloudflare imports
packages/tsconfig   Shared TypeScript config, which extends @underpin/config
scripts             Repo scripts, such as the `lint:components` check
```

The dashboard talks to the API only through oRPC. It imports types from `api/orpc` and schemas from `@slype/core`, and never server code. Oxlint enforces both.

## Agent docs by area

Read the file for the area you work in.

- [`apps/api/AGENTS.md`](apps/api/AGENTS.md): file layout, auth and workspaces, the REST API, clicks and stats, custom domains, favicons and the Docker image
- [`apps/edge/AGENTS.md`](apps/edge/AGENTS.md): the cloud Worker, its config and its Miniflare tests
- [`apps/web/AGENTS.md`](apps/web/AGENTS.md): file layout, component rules, formatting, routes and queries, and the type check without the UI link
- [`apps/www/AGENTS.md`](apps/www/AGENTS.md): the marketing site, its Worker, the waitlist and what may appear on the page
- [`packages/core/AGENTS.md`](packages/core/AGENTS.md): what may live in the shared package
- [`packages/database/AGENTS.md`](packages/database/AGENTS.md): migrations, `citext` and test databases
- [`packages/redirect/AGENTS.md`](packages/redirect/AGENTS.md): the handler, its entry points and the adapters
- [`packages/tsconfig/AGENTS.md`](packages/tsconfig/AGENTS.md): the shared compiler settings

## Running the app

`bun run dev` runs each app's `dev` task through Turbo: `apps/api` runs Hono on `API_PORT`, `apps/web` runs Vite on `WEB_PORT`, which proxies `/api` to the API, and `apps/www` runs the marketing site on `WWW_PORT`. All three read the root `.env`, which sets ports 6771, 6773 and 6775. Check whether those ports already answer before you start a server, and stop only what you started. To run two checkouts at once, give the second one other ports in its `.env`.

Docker Compose must pin `name: slype`, so every worktree shares one Postgres. `bun run docker:down` and `docker:restart` therefore stop it for every worktree, so prefer `docker:up`, `docker:ps` and `docker:logs`. Never bind mount a path from the repo directory: deleting that worktree breaks the container.

`docker compose up -d` starts Postgres on `127.0.0.1:6770`. Copy `.env.example` to `.env` to point the apps at it.

## Environment

Each package reads `process.env` only in its `env.ts`, through `@t3-oss/env-core` and a Zod schema, and the `node/no-process-env` lint rule enforces that. A config file may read it too. Every variable other than the app's own secrets is optional or has a default, and a new integration's variables must be optional too: a missing one turns its feature off. An empty variable counts as unset, because Compose passes an unset one as an empty string. The API's variables are listed in `apps/api/AGENTS.md`.

## Code rules

CI checks each of these rules, so a change that breaks one fails there. `bun run lint:checks` runs the `@underpin/checks` CLI, which reads `underpin.config.ts`: it holds the names, comments, intl, hosts and colours checks.

- **Names**: a `get*` function always returns a value, and a `find*` function may return `undefined` or `null`. The `names` check reads each function's return type with the TypeScript 5 compiler API. Test and `*.e2e.ts` files are skipped. It reads the `tsconfig.json` of every app and package, so a new one needs a `tsconfig.json` at its root to be checked.
- **Colours**: every colour comes from the `@underpin/ui` tokens. The `colors` check fails on a colour literal in `apps/api/src`, `apps/web`, `apps/www/src` or `packages/core/src`. The exceptions are `apps/web/src/app.css` and `apps/www/src/styles.css`, which set the product's brand accent through the `@underpin/ui` brand tokens.
- **API names**: router keys, operationIds and REST routes follow the convention in the [`@underpin/orpc` README](https://github.com/underpinhq/underpin/tree/main/packages/orpc#readme). `apps/api/src/orpc/naming.test.ts` runs `expectRouterNaming` on `appRouter` and `restRouter`, and lists each verb Slype adds, with its reason, and each singleton router.
- **Comments**: no issue IDs, pull request numbers or agent markers. The `comments` check fails on them.
- **Unused code**: no unused file, export or dependency. An export that nothing else imports loses its `export`. `bun run lint:knip` checks this, and `knip.config.ts` lists each exception with its reason.
- **Imports**: `apps/web` and `apps/www` use the `~/*` alias for their own files. `apps/api` and the packages use relative imports, so the dashboard can type check the router it imports.
- **Dashboard rules**: the `intl` and `hosts` checks and `lint:components` guard the dashboard. `apps/web/AGENTS.md` explains each.

## Verification checklist

Run these before you open a pull request. CI runs steps 1 to 6 and step 10. On a pull request that changes only `apps/web`, `apps/edge`, `apps/www` or docs, CI runs only the test files that import a changed file, so run the whole suite here. The push to `main` runs every test again.

1. `bun install --frozen-lockfile`
2. `bun run check-types`
3. `bunx oxlint --deny-warnings .`
4. `bunx oxfmt --check .`
5. `bun run lint:checks`, `lint:components` and `lint:knip`. The pattern checks in `lint:checks` run `git grep`, so they read only tracked files: `git add` a new file first.
6. `cp .env.example .env` if the worktree has no `.env`, `docker compose up -d`, then `bun run test`. Without `.env` the database tests skip, the run still exits 0, and it prints a warning. Read the skip count.
7. `bun run dev`, then confirm both processes start.
8. `curl http://localhost:6771/api/health` and `curl http://localhost:6773/api/health`, or the ports your `.env` sets. Both return `{"status":"ok"}`. The second request goes through the Vite proxy.
9. Stop the server with Ctrl+C, or send `SIGTERM` to its process by its exact PID. Confirm nothing still listens on those ports.
10. `bun run test:docker` if the change touches the image, the entrypoint, shutdown or what the build context lets in. CI runs this in its `docker` job.
