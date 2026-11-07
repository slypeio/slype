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

Turborepo and Bun workspaces (never npm), Hono, oRPC, Prisma, `better-auth`, Postgres, React and `@dirstack/ui`. Never use `@dirstack/ui` 1.x from npm. Until 2.0 is published, the app links `~/sites/highseat/packages/ui` locally, as the MVP plan describes. Make UI fixes in Highseat. Linting and formatting use Oxlint with the `@dirstack/kodeks/oxlint-tanstack` preset, and Oxfmt. Tests use `bun test --isolate`, which gives each test file a fresh global, so no test can rely on state another file left behind. Dependencies use caret ranges. Keep `@better-auth/core` on the same version as `better-auth`, and keep Prisma on 7.x, because npm's `latest` tag points at an 8.0 release candidate.

## Project structure

```
packages/database   Prisma schema, migrations and client
packages/lint-names The `lint:names` check
packages/redirect   Shared redirect handler with no Cloudflare imports
packages/tsconfig   Shared TypeScript config
apps/app            Bun server, the only thing in the Docker image
apps/edge           Cloudflare Worker, deployed only for cloud
scripts             Repo scripts, such as the `lint:components` check
```

`apps/edge` arrives with its issue, and the other packages exist. In `apps/app`, `src/server` holds the Hono API, `src/web` holds the React dashboard and `src/shared` holds the schemas both use.

`packages/redirect` has three entry points. `@wend/redirect` holds the handler and interfaces, and must stay free of Prisma and Bun APIs so a Worker can import it. `@wend/redirect/postgres` holds the self-hosted adapters. `@wend/redirect/contract` holds the test suite that every adapter must pass.

The app serves the hostname in `BETTER_AUTH_URL` and loopback hosts. Every other host goes to the redirect handler. After a write to a link or domain, call `invalidateLink` or `invalidateDomain` on `linkLookup` from `apps/app/src/server/redirect.ts`, or the old value stays cached for up to 60 seconds.

## Running the app

Start dev servers with `devport run`, not `bun run dev`, and print this checkout's URLs with `devport`. Each worktree gets its own ports. Check whether the URL already answers before you start a server, and stop only what you started.

Docker Compose must pin `name: wend`, so every worktree shares one Postgres. `bun run docker:down` and `docker:restart` therefore stop it for every worktree, so prefer `docker:up`, `docker:ps` and `docker:logs`. Never bind mount a path from the repo directory: deleting that worktree breaks the container.

`docker compose up -d` starts Postgres on `127.0.0.1:6770`. Copy `.env.example` to `.env` to point the app at it.

## Environment

Each package reads `process.env` only in its `env.ts`, through `@t3-oss/env-core` and a Zod schema, and the `node/no-process-env` lint rule enforces that. The server refuses to boot without `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` and `DATABASE_URL`. Every other variable is optional or has a default, and a new integration's variables must be optional too: a missing one turns its feature off. `COUNTRY_DATABASE_PATH` lives in `country-env.ts`, because the image build runs `geo:update` before any secret exists. An empty variable counts as unset, because Compose passes an unset one as an empty string.

## Code rules

CI checks each of these rules, so a change that breaks one fails there.

- **Names**: a `get*` function always returns a value, and a `find*` function may return `undefined` or `null`. `bun run lint:names` reads each function's return type with the TypeScript 5 compiler API.
- **Formatting a figure or date**: every `Intl` formatter and every `@dirstack/utils` formatter lives in `src/web/lib/dates.ts` or `src/web/lib/stats.ts`. Other code calls the functions there, such as `formatCount`. `bun run lint:intl` and an Oxlint rule enforce this.
- **Component layout**: `src/web/components/<area>/` holds one screen area's components, and a component two areas share sits in `components/` itself. A component file exports only components and types, and everything else goes in `lib/`. `lib/` imports no component and nothing from `@dirstack/ui`, because CI type checks it without the link. A `.ts` file in `components/` is one that needs `@dirstack/ui` but renders nothing, such as `form.ts`. `bun run lint:components` enforces this.
- **Hosts**: the dashboard loads nothing from a third-party host. `bun run lint:hosts` fails on an absolute URL in `src/web`, except in a `placeholder`, an `href` or a `.invalid` address.
- **Colours**: every colour comes from the `@dirstack/ui` tokens. `bun run lint:colors` fails on a colour literal in `apps/app`.
- **Comments**: no issue IDs, pull request numbers or agent markers. `bun run lint:comments` fails on them.
- **Unused code**: no unused file, export or dependency. An export that nothing else imports loses its `export`. `bun run lint:knip` checks this, and `knip.jsonc` lists each exception with its reason.

## Docker image

The root `Dockerfile` builds the self-hosted image, and [`docs/self-hosting.md`](docs/self-hosting.md) is the operator guide. `bun run test:docker` builds the image and runs it with only `DATABASE_URL` and the app's own secrets, against an empty database. It signs up, creates a link, follows the redirect and stops the container during live traffic. CI runs it in the `docker` job. Run it before you open a pull request that touches the image, the entrypoint or shutdown.

The image bundles the server into one file and keeps only the Prisma CLI in `node_modules`, so a package the server needs at runtime must be bundleable. The entrypoint applies migrations and then `exec`s Bun, so Bun is PID 1 and receives `SIGTERM` directly. Never wrap the server in `bun run` or a shell that stays alive. A new workspace package needs its `package.json` copied in the `Dockerfile`, or `bun install --frozen-lockfile` fails there.

## Database

`bun install` generates the Prisma client. Change `packages/database/prisma/schema.prisma`, then run `bun run db:migrate` to create the migration, and commit it. Read the generated SQL first.

`db:migrate` is `prisma migrate dev`, which needs a terminal and can offer to reset the database. Never accept that on the shared `wend` database. To apply migrations without a prompt, run `bun run db:deploy`. To work on your own database, set `DATABASE_URL` for the command, because a variable that is already set wins over `.env`.

`bun run db:seed` fills the database with demo workspaces, domains, links and 90 days of clicks, and signs in as `demo@example.com` / `demo1234`. It replaces what it seeded, keeps the users, and refuses to run under `NODE_ENV=production`. Seeded IDs must be UUIDs, because the API refuses anything else. A redirect test uses `http://go.localhost:6771/<slug>`.

Slugs and hostnames use the Postgres `citext` type, so unique indexes and plain equality ignore case. The first migration enables the extension. Two Prisma behaviors still need care:

- **Never call `findUnique` by slug or hostname.** Prisma merges `findUnique` calls made in the same tick into one query, then matches rows to calls in memory, case-sensitively. A slug in another case comes back as null. Use `findLinkBySlug` and `findDomainByHostname` from `@wend/database`, which use `findFirst`.
- **`contains` and `startsWith` stay case-sensitive on `citext` columns.** Pass `mode: "insensitive"` for a search that ignores case.

The `Domain_workspaceId_required` check lives only in the migration, because Prisma cannot express it. A non-shared domain must have a workspace.

Tests that need Postgres use `createTestDatabase` from `@wend/database/test-database`. It builds a database with a random name from the migrations and drops it afterwards. Those tests skip when `DATABASE_URL` is unset or Postgres is down, and they fail instead when `CI` is set.

## Auth and workspaces

`better-auth` serves `/api/auth/*` and oRPC serves `/api/rpc/*`. `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` are the app's own settings, and the server refuses to boot without them. An older `.env` needs `BETTER_AUTH_SECRET` copied from `.env.example`.

`better-auth` rate limits by `x-forwarded-for`, so `createFetch` in `client-ip.ts` sets that header from the TCP peer. Behind a reverse proxy, set the optional `TRUSTED_PROXIES` to the proxy's address, or every client shares one limit and every click gets an empty country. The limiter runs only under `NODE_ENV=production`.

Every procedure that touches workspace data takes `workspaceInput` and uses `requireRole`, which answers 403 to anyone without that role in that workspace:

```ts
authedProcedure.input(workspaceInput.extend({ name })).use(requireRole("admin"))
```

A procedure that API keys may also call uses `accessProcedure` and `requireAccess` instead. A session needs the role and a key needs the scope. Both give the handler `context.workspace` and `context.domainLimit`:

```ts
accessProcedure.input(workspaceInput).use(requireAccess({ role: "member", scope: "links:read" }))
```

Call `requireDomainAccess` before any read or write of one domain's data. Pass `workspaceWide: true` for a change that crosses domains, such as renaming a tag. API key management stays session-only, so a leaked key cannot create a wider one.

Member changes live in `rpc/members.ts`, and the role rules in `src/shared/members.ts`, which the dashboard also reads. Each change calls `lockWorkspace` in its transaction and reads roles again, because the role from `requireRole` can be out of date. Removing a member deletes the API keys they created. `apiKeys.create` holds `lockMembership` so a removal cannot miss a new key. Invites are signed links with no table: see `invites.ts`, and never match one on email. A used invite leaves a row in `Verification`.

Check ownership of every ID in the input. The schema lets a `Link`, `ApiKey` or `LinkTag` point at another workspace's domain or tag. A `Link` on a shared domain is the one valid exception.

Links and tags are also the public REST API under `/api/v1`, authenticated with `Authorization: Bearer wend_...`. A procedure joins it through `.route()` and an entry in `restRouter`. That API ignores cookies, because it has no CSRF check. The database stores only the SHA-256 hash of a key.

Every link write calls `getWritableLink` first inside its transaction. That call takes a row lock, so an overlapping block or rename cannot be overwritten. A link on a shared domain can be archived, but its slug cannot change and it cannot be deleted, because those slugs are never reused. `.well-known` is refused as a first slug segment on every domain, and shared domains also refuse the paths in `SHARED_DOMAIN_RESERVED_SLUGS`.

Scope every query in the handler to `context.workspace.id`, never to an ID from the input. The active workspace on the session is only the dashboard's default, so a procedure never reads it to decide access.

## Clicks and stats

The redirect handler fills `device`, `browser`, `isBot` and `referrer` from the request, and asks `CountryLookup` for the country. All of that runs after the response. The handler passes the request to the lookup and never reads an IP itself, so an address cannot reach a click. Never log an error from a lookup: it can quote the address.

The self-hosted lookup reads a local MMDB file. `bun run geo:update` downloads DB-IP's IP to Country Lite database to `COUNTRY_DATABASE_PATH`, with no account, and the server loads it at boot. A missing or corrupt file leaves the country empty and is never a boot error. The file is gitignored. The database is licensed under CC BY 4.0, so any page that shows country data must credit DB-IP with a link to `https://db-ip.com`.

The address comes from `findClientIp` in `client-ip.ts`, so any new entry point must wrap its handler in `createFetch`. Never read `cf-connecting-ip` or `cf-ipcountry` in `apps/app`, because a client can forge both.

A click is a bot when `isbot` matches its user agent or it has no user agent. Bots stay in `Click` and out of all stats. Stats days are UTC.

Lifetime totals add `Link.importedClicks` and `Domain.importedClicks` to the recorded clicks. Imported clicks have no dates, so they never appear in a date range. On a shared domain, a workspace sees only its own links, and root clicks and `Domain.importedClicks` belong to no workspace.

`Click` has no workspace column. Start any query on it from `linkId` or `domainId`, as `selectClicks` in `rpc/stats.ts` does, so it uses an index.

## Custom domains

The flow and its reasons are in the design doc, and the setup steps are in [`docs/custom-domains.md`](docs/custom-domains.md). Domain code lives in `apps/app/src/server/domains`, and `rpc/domains.ts` holds the procedures.

- Go through `markVerified` and `markPending` to change a domain's status. They clear the redirect cache and call domain setup.
- Any other write to a domain must call `context.domains.invalidateDomain(hostname)`.
- `context.domains.resolver` is the only way to reach DNS, so tests can use the fake one in `test-app.ts`.
- A `verified` domain with no TXT record returns to `pending` at the background check. An importer must create domains as `pending`.

## Dashboard

The dashboard uses TanStack Router and Query. Routes live in `src/web/routes`. Vite regenerates `src/web/routeTree.gen.ts`, and that file is committed.

The root `postinstall` script links `~/sites/highseat/packages/ui` into `apps/app/node_modules/@dirstack/ui`, and it skips the link when that folder is missing. CI has no link, so the code splits in two:

- **`apps/app/tsconfig.json`** covers `src/server`, `src/shared` and `src/web/lib`, and it runs in CI. Keep `src/web/lib` free of `@dirstack/ui` imports. Tests of dashboard code belong there too.
- **`apps/app/src/web/tsconfig.json`** covers all of `src/web`. `check-types` runs it only when the link exists, and prints a warning when it skips it.

The linked package resolves its imports from the Highseat checkout. A dependency that holds module state and is shared with the app must be in `resolve.dedupe` in `vite.config.ts`.

Stats screens live at `/stats`, `/links/$linkId/stats` and `/domains/$domainId/stats`, and they take an optional `days` search param. Their route files end the first segment with `_` (`links_.$linkId.stats.tsx`), so they stay full pages whatever `links` or `domains` routes exist beside them. Link to them from any screen.

A route's `loader` warms its page's queries and is never awaited, so a click navigates at once. The loader and the page must build the same query, so stats pages take theirs from `lib/stats-queries.ts`. A loader reads the workspace with `findActiveWorkspace`. Prefetch nothing the caller's role cannot read: a refused prefetch reloads the workspace list.

A `Tooltip` opens on hover and focus alone. Text that a phone must reach goes on a `HintBadge`, which also opens on a tap.

Read the current workspace with `useCurrentWorkspace` and pass its `id` to procedures. After a mutation that changes what a route guard reads, invalidate with `refetchType: "all"`: a plain invalidation skips a query no mounted component observes, and the guard then reads the old answer.

## Favicons

The dashboard loads site icons from `GET /api/favicon?hostname=`, and `src/server/favicons.ts` fetches each site's own `/favicon.ico`. A destination's hostname never goes to a third party such as Google, so never point an `<img>` at one. The route needs a session.

Every hop goes through `requestPublicUrl`: it resolves the name, refuses the name if any address is private, and pins the request to a checked address. Redirects are followed by hand so each hop repeats that check. Never hand this code a plain `fetch`. Never log its errors, because they can quote an address. Only raster images pass, by their first bytes, because an SVG can carry script. A site with no usable icon shows its first letter.

## Dub importer

The steps are in [`docs/importing-from-dub.md`](docs/importing-from-dub.md). The code lives in `apps/app/src/server/importers/dub`, and `rpc/imports.ts` holds the procedures.

- `client.ts` is the only code that reaches Dub, and it can only send `GET`. Agents never write to Dub.
- Saving goes through the `imports/dub` procedure, because only the server process can clear its own redirect cache. `bun run import:dub` is a dry run and has no way to save.
- A preview runs in a read-only Postgres transaction, so a write in that path fails.
- Page through Dub with `page`. Its `startingAfter` cursor skipped 53 of 228 links.
- Dub's `_root` link is a domain's root row, so it becomes `Domain.importedClicks` and never a `Link`.
- Totals are replaced, never added, and a rerun matches a link by domain, slug and destination. Wend stores no Dub link ID, so a rerun brings back a link renamed or deleted in Wend.
- A key must pass `dubApiKeySchema`, and `client.ts` turns every `fetch` failure into a `DubApiError` with no cause, because Bun's error quotes the Authorization header.
- `imports/*` procedures call `context.keepRequestOpen()` after their access check, because Bun closes a request after 10 idle seconds.
- Password-protected links and links with an expiry date import as `archived`, so they cannot become public.
- Tests use `createFakeDub` from `test-dub.ts`. They never call Dub.

## Verification checklist

Run these before you open a pull request. CI runs steps 1 to 6 and step 10.

1. `bun install --frozen-lockfile`
2. `bun run check-types`
3. `bunx oxlint --deny-warnings .`
4. `bunx oxfmt --check .`
5. `bun run lint:comments`, `lint:intl`, `lint:components`, `lint:hosts`, `lint:colors`, `lint:names` and `lint:knip`. The `git grep` checks read only tracked files, so `git add` a new file first.
6. `cp .env.example .env` if the worktree has no `.env`, `docker compose up -d`, then `bun run test`. Without `.env` the database tests skip, the run still exits 0, and it prints a warning. Read the skip count.
7. `devport run`, then confirm both processes start.
8. `curl <api URL>/api/health` and `curl <app URL>/api/health`, using the URLs from `devport`. Both return `{"status":"ok"}`. The second request goes through the Vite proxy. The main checkout uses ports 6771 and 6773.
9. Stop the server with Ctrl+C, or send `SIGTERM` to the `devport` process by its exact PID. Confirm nothing still listens on those ports.
10. `bun run test:docker` if the change touches the image, the entrypoint or shutdown. CI runs this in its `docker` job.
