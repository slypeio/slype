# apps/api: agent guidelines

The Bun server. It serves the API, auth and redirects, and in the Docker image also the built dashboard. Read the root [`AGENTS.md`](../../AGENTS.md) first.

## File layout

```
src/index.ts        Boots the server: wires the services and starts the job runner
src/app.ts          The Hono app: health, auth, oRPC, the REST API, the favicon route, workspace icons and body limits
src/edge.ts         The `/api/edge/*` routes the cloud Worker calls
src/env.ts          The server's settings
src/country-env.ts  The one setting `geo:update` reads
src/test-app.ts     Builds the app with fakes for tests
src/testing.ts      What `apps/edge`'s tests import from the app
src/orpc/           The router (`index.ts`), the procedures and their middleware, and `routers/`
src/lib/            Helpers: auth, sign-up rules, API keys, invites, hostnames, client IPs, host routing, shutdown
src/services/       Units with state or outside I/O: redirect wiring, country lookup, favicons,
                    the dashboard's static files, Highseat analytics,
                    domains (DNS, Caddy, verification, the TLS check, shared domains), the Dub importer
                    and `cloudflare/`, the KV client
src/jobs/           Background work: the job list in `registry.ts`, the domain checker, the KV sync,
                    the `Outbox` purge and the hostname cleanup
scripts/            `seed`, `geo:update`, `import:dub`, `kv:backfill` and the Docker image test
Dockerfile          The self-hosted image, built from the repository root
```

A file goes in `services/` when it holds state, such as a cache, or reaches something outside the process other than Postgres: DNS, HTTP, a file or Caddy. Every other helper goes in `lib/`. Code that runs on a schedule goes in `jobs/`. Imports between files are relative, because the dashboard type checks the router through `api/orpc`, and an alias would resolve against its own folder.

`package.json` exports `./orpc` and `./testing`. The dashboard imports types from `./orpc` and nothing else. `./testing` exists for `apps/edge`'s tests, which run the Worker against the real app.

## Environment

The server refuses to boot without `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` and `DATABASE_URL`. The optional `DASHBOARD_PATH` names the built dashboard's folder: the image sets it, and without it requests for dashboard pages return 404, as in development, where Vite serves the dashboard. `COUNTRY_DATABASE_PATH` lives in `src/country-env.ts`, because the image build runs `geo:update` before any secret exists. Its default is `apps/api/data/country.mmdb`. The optional `SHARED_DOMAINS` lists hostnames that every workspace can create links on. At boot, `src/services/domains/shared-domains.ts` creates each one as a verified shared domain, or marks an existing shared row verified, and calls `invalidateDomain`, which queues the KV row when the sync is on. A second boot changes nothing. It skips a hostname a workspace owns and the dashboard's own, and never asks the TLS server, because the operator routes a shared hostname themselves. The scripts read the root `.env` through `--env-file=../../.env`.

## The cloud version

The cloud version serves short links from a Cloudflare Worker in `apps/edge`, which reads links from KV and sends clicks back through a queue. This app keeps KV current and stores the Worker's clicks. [`docs/cloud-edge.md`](../../docs/cloud-edge.md) describes the Worker and its deploy. Every variable below is optional, and a self-hosted install sets none of them.

- `EDGE_API_SECRET` turns on `/api/edge/*` in `src/edge.ts`: lookups on a KV miss, and click batches from the Worker's queue. Those routes read any workspace's links, so they need the secret, and they answer 404 without it. Clicks go through `saveClicks` from `@slype/redirect/postgres`, the same insert as self-hosted clicks, and a click whose ID is stored already is skipped.
- `CLOUDFLARE_KV_ACCOUNT_ID`, `CLOUDFLARE_KV_API_TOKEN` and `CLOUDFLARE_KV_NAMESPACE_ID` turn on the KV sync in `src/jobs/kv-sync.ts`, and make `src/services/cloudflare/kv-domain-sync.ts` queue every domain change for it. `src/jobs/outbox-purge.ts` deletes old `Outbox` rows on every install. All three or none: a partial set logs a warning and leaves KV alone. `src/services/cloudflare/kv.ts` is the only code that calls Cloudflare's KV API, and its errors never quote the token. When Cloudflare refuses some keys, only their `Outbox` rows count a failed attempt.

The sync copies `Outbox` rows to KV every 2 seconds, and parks a row after 5 failures so later rows keep flowing. A reconcile at boot, every hour and whenever a row is parked makes KV match Postgres, writing only keys whose value hash in KV metadata changed. Every install deletes `Outbox` rows older than a week, so a self-hosted install, which never processes them, stays small. `/api/edge/clicks` keeps each valid click in a batch and answers 400 only to a body that is not a batch, because the Worker drops a batch on a 400 or 413 and retries every other answer. A link write adds its row in the link's transaction, so a new link write must do the same, as `getUpsertOutboxData` in `src/orpc/routers/links.ts` does. A domain write needs nothing extra: with the sync on, `invalidateDomain` also adds a domain row, which the sync resolves from the current `Domain`. A change that deletes links without deleting their domain, such as deleting a workspace with links on a shared domain, adds a `delete` row for each link.

## Background jobs

Every background job runs on pg-boss, in the app's own Postgres, so self-hosting stays one container plus Postgres. `src/lib/job-runner.ts` starts it with the server: pg-boss creates and migrates its `pgboss` schema at start, and the shutdown stops it beside the server, inside the same 5 seconds. `src/jobs/registry.ts` lists every job by queue name, with its cron schedule in UTC. Never add a `setInterval` or a self-scheduling `setTimeout` for background work: add a job there.

| Job                | Schedule          | Also runs at start | On failure                                    |
| ------------------ | ----------------- | ------------------ | --------------------------------------------- |
| `domain-checks`    | every 10 minutes  | no                 | waits for the next run                        |
| `hostname-cleanup` | hourly, at :30    | no                 | waits for the next run                        |
| `kv-sync`          | every 2 seconds   | yes                | retries from 2 seconds, doubling to 5 minutes |
| `oauth-cleanup`    | hourly, at :05    | no                 | waits for the next run                        |
| `receipt-purge`    | hourly, at :45    | yes                | waits for the next run                        |
| `outbox-purge`     | hourly, at :15    | yes                | waits for the next run                        |

- The app runs as one instance, so a job may keep state between runs in memory. A restart forgets it, which only delays the next reconcile or cleanup by one run. Running a second instance needs that state moved to Postgres first.
- Each queue is `exclusive`, so at most one run of a job is queued or active. A run that outlasts its interval makes the next one skip, and while a `kv-sync` retry waits, its schedule queues nothing.
- A job whose feature is off is `undefined` in the registry, and the runner removes its schedule at start. That covers `kv-sync` without the KV variables, and `hostname-cleanup` on Caddy.
- A running job sends a heartbeat every 5 seconds. pg-boss checks heartbeats every 10 seconds, so after a crash the job's queue frees within about 20 seconds of the restart. A job that a shutdown cuts short fails: `kv-sync` retries after the restart, and the other jobs wait for their next run. Finished jobs, and queued jobs no worker took, are deleted after an hour, so the `pgboss` tables stay small.

## Analytics

`src/services/analytics/` sends product analytics to Highseat. `events.ts` lists every custom event and its properties, and `client.ts` holds the server client, which `context.analytics` exposes. Tracking is off unless `HIGHSEAT_SITE` and `HIGHSEAT_SECRET` are both set under `NODE_ENV=production`, so self-hosters send nothing by default. With tracking off, Highseat's dry run logs each event at debug, and `instance/get` gives the dashboard a null `highseatSite`, so it loads no tracker. A bad secret turns tracking off with a warning, never a boot error: `createTracker()` from `highseat` 0.12 reports it to `onError` instead of throwing.

- Call `context.analytics.track` once, after the action has succeeded, in one statement at the end of the handler. It never throws and never waits.
- An event's properties hold ids, counts and enums only. Never an email, a name, a hostname, a slug or a destination. A new event goes in `events.ts` and in the samples in `client.test.ts`.
- Pass `userId` for a user's own action. An event without one goes to the workspace owner, as the background domain check does.
- The server sends no IP or user agent. The dashboard's `identify` links the user's page views to these events.
- The redirect path never tracks. Short-link visitors stay out of Highseat.
- Route tests use `createTestAnalytics` from `test-analytics.ts`, which `createTestApp` exposes as `tracked` and which records events before the owner lookup. `client.test.ts` passes `createTestTracker()` from `highseat/testing` as the client's `tracker`, so no test fakes `fetch` or reads Highseat's request format.

## Hosts and the redirect cache

The app serves the hostname in `BETTER_AUTH_URL` and loopback hosts. Every other host goes to the redirect handler. After a write to a link or domain, call `invalidateLink` or `invalidateDomain` on `linkLookup` from `src/services/redirect.ts`, or the old value stays cached for up to 60 seconds.

## Docker image

`Dockerfile` builds the self-hosted image from the repository root: `docker build --file apps/api/Dockerfile .`. Its `dashboard` stage runs `vite build`, and the server serves the result from `DASHBOARD_PATH` through `src/services/dashboard.ts`. Only the dashboard host reaches those files, so the redirect path never touches them. A path with no file of its own gets `index.html`, except under `/api` and for a missing file with an extension, which answer 404. A new file the dashboard build reads must be copied in its stage and allowed in the root `.dockerignore`. On every push to `main`, CI's `docker` job publishes the image it tested to `ghcr.io/slypeio/slype` under the commit SHA. After the `check` and `docker` jobs pass, the `release` job tags that image `main`, then deploys Slype Cloud ([`docs/cloud-edge.md`](../../docs/cloud-edge.md#deploys)). The image sets `REVISION` to the commit, and `/api/health` reports it, so CI can tell when the new build runs. [`docs/self-hosting.md`](../../docs/self-hosting.md) is the operator guide. `bun run test:docker` builds the image, or takes the one `SLYPE_IMAGE` names, and runs it with only `DATABASE_URL` and the app's own secrets, against an empty database. It loads the sign-in page and its script, opens a deep link, loads every icon the page and its web manifest name, signs up, creates a link, follows the redirect and stops the container during live traffic. CI runs it in the `docker` job. Run it before you open a pull request that touches the image, the entrypoint or shutdown.

The image bundles the server into one file and keeps only the Prisma CLI in `node_modules`, so a package the server needs at runtime must be bundleable. `docker-entrypoint.sh` applies migrations and then `exec`s Bun, so Bun is PID 1 and receives `SIGTERM` directly. Never wrap the server in `bun run` or a shell that stays alive. A new workspace package needs its `package.json` copied in the `Dockerfile` and allowed in the root `.dockerignore`, or `bun install --frozen-lockfile` fails there.

## Seed data

`bun run db:seed` runs `scripts/seed.ts`. It fills the database with a made-up company, Ferrowly, with its domains, tagged links and 120 days of clicks that end with all of today, and signs in as `demo@example.com` / `demo1234`. The README and website screenshots come from this data, so keep it believable. A second workspace, Lowtide Studio, holds the edge cases: a blocked link, links with no clicks, a pending domain and links on the shared `slype.localhost`. Its random numbers come from a fixed seed, so a rerun draws the same chart. It replaces what it seeded, keeps the users but updates their names, and refuses to run under `NODE_ENV=production`. Seeded IDs must be UUIDs, because the API refuses anything else. A redirect test uses `http://slype.localhost:6771/demo-shared` or `http://lowtide.localhost:6771/<slug>`.

## Request body limits

`createApp` caps every body on `/api/auth/*`, `/api/rpc/*` and `/api/v1/*` at `MAX_BODY_BYTES` (1 MB), and on `/api/edge/*` at `MAX_EDGE_BODY_BYTES` (4 MB), with Hono's `bodyLimit`. The cap runs before oRPC reads the body, so before a procedure checks the caller's role. A declared `content-length` over the cap is refused unread, and a streamed body stops being read once it passes the cap. Either answers 413 with a `PAYLOAD_TOO_LARGE` error. `Bun.serve` in `src/index.ts` sets `maxRequestBodySize` to the edge cap as a backstop, in place of Bun's default of 128 MB. The caps are constants, not settings. A procedure that takes a file, such as a workspace icon, still validates its own smaller size in `.input()`. A new route that needs a larger body gets its own `bodyLimit` and must stay under the Bun backstop.

## Auth and workspaces

`better-auth` serves `/api/auth/*` and oRPC serves `/api/rpc/*`. `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` are the app's own settings, and the server refuses to boot without them. An older `.env` needs `BETTER_AUTH_SECRET` copied from `.env.example`.

`SIGN_UP=invite` makes sign-up invite-only. The rule lives in `src/lib/sign-up.ts` and runs in the `better-auth` hooks on user creation, so it covers every sign-up route. It lets the first user through, and each invite creates one account. The invite is marked used only after the user insert, because `better-auth` runs sign-up without a transaction, so a failed sign-up keeps its invite. The dashboard reads `instance.get` to hide the sign-up link.

`createFetch` in `src/lib/client-ip.ts` finds each request's client once, with `resolveClientIp` from `@underpin/utils`. It replaces `x-forwarded-for` with that one address, which `better-auth` rate limits by, and keeps it for the country lookup. Without `TRUSTED_PROXIES` the client is the TCP peer. Behind a reverse proxy, set the optional `TRUSTED_PROXIES` to the proxy's address, or every client shares one limit and every click gets an empty country. The `cloudflare` entry also trusts `cf-connecting-ip`, but only when the hop before the trusted proxies, or the TCP peer if none is listed, sits in Cloudflare's ranges (`CLOUDFLARE_IP_RANGES`). Slype Cloud runs behind Cloudflare and then Traefik, so it sets `cloudflare` plus the overlay network's range. The limiter runs only under `NODE_ENV=production`.

Every procedure that touches workspace data takes `workspaceInput` and uses `requireRole`, which answers 403 to anyone without that role in that workspace:

```ts
authedProcedure.input(workspaceInput.extend({ name })).use(requireRole("admin"))
```

A procedure that accepts API keys or OAuth tokens uses `accessProcedure` and `requireAccess` instead. An account credential needs the scope in that workspace and its owner must still hold the required role. Both give the handler `context.workspace` and `context.domainLimit`:

```ts
accessProcedure.input(workspaceInput).use(requireAccess({ role: "member", scope: "links:read" }))
```

Call `requireDomainAccess` before any read or write of one domain's data. Pass `workspaceWide: true` for a change that crosses domains, such as renaming a tag. Pass `deletion: true` for delete operations. Connected apps can never delete records. Only a dashboard session can manage keys and connections.

Member changes live in `src/orpc/routers/members.ts`, and the role rules in `@slype/core/members`, which the dashboard also reads. Each change calls `lockWorkspace` in its transaction and reads roles again, because the role from `requireRole` can be out of date. Invites are signed links with no table: see `src/lib/invites.ts`, and never match one on email. A used invite leaves a row in `Verification`.

`Credential` holds the account owner and name. `ApiKey` stores the SHA-256 hash and a short prefix under the same ID. Each `WorkspaceGrant` holds the scopes and optional domain limit for one workspace. A key with no recorded creator belongs to its original workspace through `legacyWorkspaceId`. It cannot gain another workspace. Account settings manage the owner's keys across workspaces. Workspace integrations list and revoke only the selected workspace's grant.

Successful calls update `ApiKey.lastUsedAt` in the background at most once a minute. Only the account owner can see activity across workspaces. Keys from older installs gain a prefix on first successful use.

Use `addWorkspaceGrant` in the same transaction as the credential write. It locks the owner's membership and requires an admin in the target workspace. Do the same before expanding access. Removing a member or deleting a restricted domain or workspace removes only the affected grants. Postgres deletes the credential with its last grant. Demotion keeps link and tag scopes because members can still use them. A new scope that needs a higher role must also be removed on demotion.

Check ownership of every ID in the input. The schema lets a `Link`, `WorkspaceGrant` or `LinkTag` point at another workspace's domain or tag. A `Link` on a shared domain is the one valid exception.

The public REST API includes workspace discovery, links, tags, domains and stats under `/api/v1`. Send a personal API key or OAuth access token in the `Authorization: Bearer` header. A procedure joins it through `.route()` and an entry in `restRouter`. Give each operation a stable `operationId`, summary, documented inputs and an output schema for `/api/v1/openapi.json`. That API ignores cookies, because it has no CSRF check. The link list pages by offset: `page` (1-based) and `perPage` in, `{ items, total, page, perPage, pageCount }` out, so the dashboard's table can show the count and jump to any page. A page past the end returns no items and the real count. It sorts by `sort` (`link`, `createdAt` or `clicks`) and `order` (`asc` or `desc`), newest first by default. A clicks sort ranks every matching link in Postgres, imported clicks included, before it pages.

Every link write calls `getWritableLink` first inside its transaction. That call takes a row lock, so an overlapping block or rename cannot be overwritten. A link on a shared domain can be archived, but its slug cannot change and it cannot be deleted, because those slugs are never reused. `.well-known` is refused as a first slug segment on every domain, and shared domains also refuse the paths in `SHARED_DOMAIN_RESERVED_SLUGS`.

Scope every query in the handler to `context.workspace.id`, never to an ID from the input. The active workspace on the session is only the dashboard's default, so a procedure never reads it to decide access.

## Model Context Protocol

The dashboard host serves a stateless `/mcp` endpoint before the dashboard fallback. Vite proxies that path and OAuth discovery in development. On a short domain, `mcp` remains a valid slug.

Better Auth issues tokens for the dashboard origin plus `/mcp`. Keep the discovery routes in `src/lib/oauth.ts` ahead of the dashboard fallback. The dashboard submits the original signed query to `oauth.decide`. Each approval creates a separate credential, even for the same client. Its ID stays in `grant_id` across refreshes. Use `@underpin/mcp/better-auth` to configure the provider and verify tokens. Require a subject before looking up the credential. Check the owner, client and workspace grants on every request. Only signing keys may be cached.

Better Auth groups refresh tokens by user and client when it detects replay. Keep the adapter override local to each token or revocation request. Use the stored refresh token’s `referenceId` to revoke only that approval. Add any required login prompt before Better Auth signs the authorization query. Pass the signed query through unchanged.

`src/services/mcp.ts` discovers grants through `GET /api/v1/workspaces` on each request. The OpenAPI adapter sends tool calls through `app.fetch` with the same bearer token. Keep access checks in the public routes. Give each new operation a tool or a reason to hide it in `getExposure`. Check the tool list on both supported protocol versions.

After an intentional change to the public API, regenerate `openapi.json` from `apps/api` and review the diff.

```sh
bun -e 'import { formatOpenApiSnapshot } from "@underpin/mcp/testing"; import { getOpenApiDocument } from "./src/orpc/openapi"; await Bun.write("openapi.json", formatOpenApiSnapshot(await getOpenApiDocument(), "/api/v1"))'
```

## Clicks and stats

The redirect handler fills `device`, `browser`, `isBot` and `referrer` from the request, and asks `CountryLookup` for the country. All of that runs after the response. The handler passes the request to the lookup and never reads an IP itself, so an address cannot reach a click. Never log an error from a lookup: it can quote the address.

The self-hosted lookup in `src/services/country-lookup.ts` reads a local MMDB file. `bun run geo:update` downloads DB-IP's IP to Country Lite database to `COUNTRY_DATABASE_PATH`, with no account, and the server loads it at boot. A missing or corrupt file leaves the country empty and is never a boot error. The file is gitignored. The database is licensed under CC BY 4.0, so any page that shows country data must credit DB-IP with a link to `https://db-ip.com`.

The lookup passes the TCP peer from `findSocketAddress` in `src/lib/client-ip.ts` to `resolveClientIp` from `@underpin/utils/http`, so any new entry point must wrap its handler in `createFetch`. An address with no country of its own counts in the country its block is registered to. Never read `cf-connecting-ip` or `cf-ipcountry` in `apps/api`, because a client can forge both.

`parseUserAgent` in `@slype/redirect` reads the browser and device with `@underpin/analytics`, and passes it the `UAParser` class from `ua-parser-js` 2.x. Only 2.x gets new patterns, and its AGPL license fits Slype, which is AGPL too. A closed-source fork needs a PRO license for it. A click is a bot when `detectBot` gives `crawler` or `missing`. Its `spoofed` reason, a browser too old for real traffic, still counts as a person. A user agent that names no device counts as desktop. Bots stay in `Click` and out of all stats.

Stats days and the links table's daily clicks start at midnight in `Workspace.timezone`, an IANA zone name that defaults to `UTC`. The dashboard sends the creator's own zone when it creates a workspace. `Click.clickedAt` holds UTC, so build every day boundary and every day grouping with `getZoneDayStart` and `getZoneDay` from `src/lib/zone-days.ts`, which let Postgres apply daylight saving. Validate a zone with `timeZoneSchema` from `@slype/core/time-zone`: it refuses bare offsets such as `+01:00`, which Postgres reads with the opposite sign.

Lifetime totals add `Link.importedClicks` and `Domain.importedClicks` to the recorded clicks. Imported clicks have no dates, so they never appear in a date range. On a shared domain, a workspace sees only its own links, and root clicks and `Domain.importedClicks` belong to no workspace. `previousClicks` counts the same number of days just before the range, so the dashboard can show the change beside the range's clicks.

`Click` has no workspace column. Start any query on it from `linkId` or `domainId`, as `selectClicks` in `src/orpc/routers/stats.ts` does, so it uses an index.

## Custom domains

The setup steps are in [`docs/custom-domains.md`](../../docs/custom-domains.md). Domain code lives in `src/services/domains`, hostname parsing in `src/lib/hostname.ts`, the background check in `src/jobs/domain-checker.ts`, and `src/orpc/routers/domains.ts` holds the procedures.

- Go through `markVerified` and `markPending` to change a domain's status. They clear the redirect cache and call domain setup. The one exception is `applySharedDomains`, which verifies a shared domain without domain setup, because the operator routes a shared hostname.
- Domain setup is Caddy (`caddy-setup.ts`) unless `CLOUDFLARE_SAAS_API_TOKEN`, `CLOUDFLARE_SAAS_ZONE_ID` and `CLOUDFLARE_SAAS_CNAME_TARGET` are all set, and then it is Cloudflare for SaaS (`cloudflare-setup.ts`). `domain-setup.ts` picks one at boot. A partial set logs a warning and uses Caddy.
- The Cloudflare setup reaches Cloudflare with plain `fetch` and imports no Cloudflare package. Each verified domain is a custom hostname, found by its hostname, so Slype stores no Cloudflare ID. Every failure becomes a `CloudflareApiError` with no cause, because Bun's error can quote the token.
- Call `addToSetup` and `removeFromSetup` rather than `setup.addDomain` and `setup.removeDomain`. The row is already committed when they run, so they log a refusal instead of failing the request. A refused add shows on the row as pending, and the background check adds the hostname again.
- `jobs/setup-reconciler.ts` runs hourly and deletes every hostname the TLS server holds that no verified or shared domain claims, which retries a failed removal. It assumes the Cloudflare zone holds only Slype's hostnames. It fails safe: a run with more than 10 leftovers, or with leftovers in more than half of the list, deletes nothing and warns, a hostname goes only after two runs in a row found it, and each delete goes through `removeFromSetup`, which reads the database again. Caddy keeps no list, so the job is off there. A restart forgets the previous run's leftovers, which only delays a delete by one run.
- A refused add counts in `Domain.setupFailures`, and `setupDetail` shows the server's reason with the attempt count. After three refusals the message stops promising a retry, though the background check keeps trying. Any successful report resets the count.
- `refreshSetupState` stores what the TLS server reports in `Domain.setupStatus` and `setupDetail`, and adds a hostname the server lost, after it checks that the row is still verified. The background check calls it for every verified domain, and `domains.verify` calls it on a verified domain. Caddy reports nothing, so both columns stay null on a self-hosted install. The columns never gate redirects.
- Tests use `createFakeDomainSetup` from `test-domain-setup.ts`, passed to `createTestApp({ domainSetup })`. They never call Cloudflare.
- Any other write to a domain must call `context.domains.invalidateDomain(hostname)`.
- `context.domains.resolver` is the only way to reach DNS, so tests can use the fake one in `src/test-app.ts`.
- A `verified` domain with no TXT record returns to `pending` at the background check. An importer must create domains as `pending`.

## Favicons

The dashboard loads site icons from `GET /api/favicon?hostname=`. `src/services/favicons.ts` asks Google's favicon service through `googleProvider` from `@underpin/favicon`, and serves the answer itself, so a viewer's browser never contacts Google. Google sees only a hostname, never a link's path, so a lookup never counts as a click on a tracked link. The route needs a session.

A subdomain with no icon falls back to its registrable domain from `tldts`, so `get.sellfy.com` shows the icon of `sellfy.com`. Private suffixes such as `vercel.app` count as public ones, so a site on a shared host never borrows the host's icon.

Only raster images pass, by their first bytes, because an SVG can carry script. Never log a lookup's errors, because they can quote an address. A failure is cached for an hour, like a miss, so an outage is not retried on every view. A site with no usable icon shows its first letter.

## Workspace icons

`workspaces.setIcon` takes the icon as a `File`, which oRPC sends as multipart form data, and `workspaces.removeIcon` deletes it. Both need an admin. The dashboard scales the image to 128 pixels first, and the server keeps only PNG, JPEG and WebP up to `WORKSPACE_ICON_MAX_BYTES`, judged by `findImageType` from `@underpin/favicon`, never by the sent type. The bytes live in `WorkspaceIcon`, a table of their own, so no workspace query loads them. `GET /api/workspaces/:id/icon` serves the icon to the workspace's members, with the same security headers as a favicon. A request whose `v` matches the stored hash is cached for a year, and any other `v` must revalidate. In tests, `callWithFile` from `src/test-app.ts` sends a procedure a file the way the dashboard does.

## Dub importer

The steps are in [`docs/importing-from-dub.md`](../../docs/importing-from-dub.md). The code lives in `src/services/importers/dub`, and `src/orpc/routers/imports.ts` holds the procedures.

- `client.ts` is the only code that reaches Dub, and it can only send `GET`. Agents never write to Dub.
- Saving goes through the `imports/dub` procedure, because only the server process can clear its own redirect cache. `bun run import:dub` is a dry run and has no way to save.
- A preview runs in a read-only Postgres transaction, so a write in that path fails.
- Page through Dub with `page`. Its `startingAfter` cursor skipped 53 of 228 links.
- Dub's `_root` link is a domain's root row, so it becomes `Domain.importedClicks` and never a `Link`.
- Totals are replaced, never added, and a rerun matches a link by domain, slug and destination. Slype stores no Dub link ID, so a rerun brings back a link renamed or deleted in Slype.
- A key must pass `dubApiKeySchema`, and `client.ts` turns every `fetch` failure into a `DubApiError` with no cause, because Bun's error quotes the Authorization header.
- `imports/*` procedures call `context.keepRequestOpen()` after their access check, because Bun closes a request after 10 idle seconds.
- Password-protected links and links with an expiry date import as `archived`, so they cannot become public.
- Tests use `createFakeDub` from `test-dub.ts`. They never call Dub.
