# Slype design

Status: approved on 2026-11-06.

## Product

Slype is an open source link shortener with self-hosting as the first-class option, and a paid cloud version. It connects many custom domains to one workspace and has a modern dashboard built with `@underpin/ui`.

The pitch is one Docker container plus Postgres. Dub's self-hosting guide depends on Vercel, Upstash, Tinybird and hosted MySQL, and it does not support Docker. `Shlink` has the features but a weak interface.

The first user is Piotr: 3 Dub workspaces, 5 domains, 344 links and 182,880 lifetime clicks. Those links use redirects, tags and click counts only. Dub owns `git.new`, so its 2 links (142 clicks) stay behind and 342 links on 4 domains move. Dub's count of 342 includes the 4 `_root` rows that hold root clicks and leaves out 2 archived links, so the import saves 340 links: 338 active and 2 archived.

## Name and domains

The project was called Wend until 2026-11-26, and this file keeps its old name so existing links still work. The site lives at `slype.io`. `slype.link` is the shared short-link domain that `apps/edge` serves in the cloud version. The code lives at `github.com/slypeio/slype`, and the workspace packages use the `@slype` npm scope.

## Licensing and distribution

- AGPLv3, with every feature open. Cloud sells hosting only.
- A contributor agreement from day one, so relicensing stays possible.
- `@underpin/ui` is public on npm under the MIT license, so self-hosters can build the dashboard from source.
- No code is copied from Dub.
- Public visitors report bugs and ideas as GitHub issues, and the backlog stays in Linear. Vulnerabilities go through GitHub's private vulnerability reporting, as `SECURITY.md` says.
- `docs/plans/` stays public. It holds no secrets, and the git history would publish it anyway.

## Version 1 scope

- Workspaces, roles and API keys limited by scope or domain
- Multiple custom domains, with per-domain root and 404 URLs
- Links, tags, bulk edit, QR codes and a UTM builder
- Click stats with bot filtering
- Dead link alerts, the main differentiator
- Importers: Dub first, then Bitly and `Shlink`
- Full data export, which also imports into a self-hosted instance
- REST API

Later: geo and device targeting, passwords, expiry, conversion tracking and webhooks.

## Stack

Hono, oRPC, Prisma, `better-auth`, Postgres and React, matching Highseat. Bun is the runtime and package manager. Background jobs run on pg-boss in the same Postgres, as in Highseat and Revinel, so self-hosting needs no other service. The app runs as one instance.

## Architecture

```
packages/redirect   Shared redirect handler with no Cloudflare imports
packages/core       Schemas and role rules that the API and the dashboard share
apps/api            Bun server: the API, auth, redirects and the built dashboard. The Docker image
apps/web            React dashboard, which reaches the API only through oRPC
apps/edge           Cloudflare Worker, deployed only for cloud
```

The layout matches Highseat's, so agents find the same paths in both repos. `apps/api` keeps procedures in `orpc/`, helpers in `lib/`, stateful units and outside I/O in `services/`, and background work in `jobs/`. `apps/web` imports only types from the API and schemas from `packages/core`, so no server code reaches the browser. The image builds from `apps/api/Dockerfile` and runs one Bun server, which serves the built dashboard as static files on the dashboard host. CI publishes it to `ghcr.io/slypeio/slype` on every push to `main`.

Three interfaces cover the differences between self-hosting and cloud:

| Interface | Self-hosted | Cloud |
|---|---|---|
| Link lookup | Postgres with an in-memory cache | Cloudflare KV, falling back to the app |
| Click storage | Batched inserts into Postgres | Cloudflare Queues into the app, stored in Postgres or ClickHouse |
| Domain setup | Caddy on-demand TLS | Cloudflare for SaaS |

Self-hosting is the default. A fresh install needs only `DATABASE_URL` and the app's own secrets. Self-hosters need no Cloudflare account. `apps/edge` stays public so advanced self-hosters can deploy it.

The first deploy, on `ex44`, is the cloud version. The app and dashboard run at `app.slype.io` on `ex44`, and the `apps/edge` Worker on Cloudflare serves every short-link hostname, including the shared `slype.link`. Self-hosting is tested on a separate server. [`docs/cloud-edge.md`](../cloud-edge.md) covers the Worker, its KV keys and its deploy.

The image applies pending migrations on every boot, before the server starts, so an upgrade is a new image and a restart. A failed migration stops the boot. `RUN_MIGRATIONS=false` turns this off for installs that migrate separately.

Check Cloudflare KV, Queues and Cloudflare for SaaS limits and pricing before building.

## Data model

- `Workspace`: name, slug, plan
- `Membership`: user, workspace, role (owner, admin or member)
- `Domain`: workspace, hostname, verification status, verified time, last check time, failed check count, setup status and detail (what the TLS server reports, cloud only), root URL, 404 URL, `shared` flag, `importedClicks`
- `Link`: workspace, domain, slug, destination, notes, status (`active`, `archived` or `blocked`), `importedClicks`
- `Tag` and `LinkTag`: tags belong to a workspace
- `ApiKey`: hashed key, scopes, optional domain limit, the user who created it
- `Click`: optional link, domain, time, country, device, browser, referrer, bot flag
- `LinkCheck`: dead link scan results
- `AbuseReport`: cloud report form only
- `Outbox`: pending changes to copy to KV

`better-auth` owns the user, session, account and verification tables. Sign-up uses email and password with no verification step, so a self-hosted instance needs no email provider. Sign-up is open by default: anyone who reaches the dashboard can create an account and its own workspaces. `SIGN_UP=invite` makes it invite-only, and the cloud instance runs that way until billing and abuse checks exist, because open sign-up on the shared domain would invite spam links. An invite-only instance still lets the first user sign up, so a new install can create its owner. After that, the server accepts a sign-up only with a usable invite link, in a `better-auth` hook on user creation, so no route can skip it. Each invite creates one account, recorded in `Verification`, and accepting it into the workspace stays a separate step. The dashboard asks `instance.get` whether an invite is needed, hides the sign-up link and explains the rule. `Session` adds `activeWorkspaceId`, the workspace that browser last switched to. Its `ipAddress` column exists because `better-auth` writes to it, and a hook keeps it null.

`Link` has its own workspace, because a shared domain holds links from many workspaces. `Domain.workspaceId` is null only on a shared domain, and a database check enforces that. The optional `SHARED_DOMAINS` variable creates shared domains: at boot the server makes each listed hostname a verified shared domain, and a second boot changes nothing. The dashboard offers shared domains in the link form and keeps them out of the workspace's domain settings. `importedClicks` holds lifetime totals from another service: link clicks on `Link` and root clicks on `Domain`.

Delete rules:

- Deleting a workspace removes its memberships, domains, links, tags and API keys. A shared domain stays, and only that workspace's links leave it.
- Deleting a domain removes its links, all of its clicks and the API keys limited to it. The caller must type the hostname to confirm.
- Deleting a link removes its clicks, tag assignments and link checks. Keeping those clicks with no link would turn them into root clicks.
- Deleting a link keeps its abuse reports and clears their link.

Slugs are unique per domain and case-insensitive. The importer flags collisions. Root URLs live on `Domain`, and root clicks are `Click` rows with no link. Raw IP addresses are never stored: the app uses the IP for country lookup, then drops it. The self-hosted lookup uses DB-IP's IP to Country Lite database (CC BY 4.0), which downloads with no account, so a page that shows country data credits DB-IP. Without the file, country stays empty. Rate limiting also holds the IP in memory until the entry is pruned, and it never reaches the database. A daily rollup table waits until there is a real need.

## Flows

### Redirect

1. Look up host and slug.
2. Return 302 for an active link. Do not use 301, because browsers cache it.
3. Record the click after the response.
4. Send a missing slug to the domain's 404 URL, and the root path to its root URL.
5. Return 410 for a blocked link, with no link to the destination.
6. Treat an archived link as a missing slug.
7. Return 404 for an unknown hostname, and for a domain that is still `pending`. A `pending` domain serves nothing, so nobody can claim a hostname and serve links on it before proving ownership.

Only a visit to an active link or a root URL records a click. A `GET` counts and a `HEAD` does not. A click from a known bot or with no user agent is stored with the bot flag, and stays out of all stats.

### Domain verification

1. A workspace adds a hostname, and it starts as `pending`.
2. The owner publishes a TXT record at `_slype-challenge.<hostname>`. Its value is derived from the workspace ID and hostname, so each workspace has its own. It uses no secret, so rotating a secret unverifies nothing.
3. The domain becomes `verified` when the owner asks for a check, or at the next background check.
4. Caddy calls `/.well-known/slype/tls-check` before it issues a certificate. The endpoint answers 200 only for a verified domain, and it reads the database rather than the lookup cache. It needs no credentials, because it reveals only what a TLS handshake reveals. It answers on every host, because Caddy in another container calls the app by a service name.
5. The TXT record stays in place. A background check looks at each domain hourly. Two checks in a row that find no record return the domain to `pending`. A DNS failure such as a timeout counts as neither result.

On the cloud instance, domain setup is Cloudflare for SaaS on the `slype.link` zone. Step 4 changes there: a domain that becomes `verified` is created as a custom hostname, and Cloudflare validates it over HTTP once the owner's CNAME reaches the target. A domain that returns to `pending`, or is deleted, loses its custom hostname. The TXT record stays the proof of ownership, so a hostname costs nothing until it is proven. The background check also reads Cloudflare's hostname and certificate status into `Domain.setupStatus` (`verified` once both are active, `pending` otherwise) and `setupDetail` (Cloudflare's reason), and the dashboard shows the CNAME and that status. The status never gates redirects, because Cloudflare serves a hostname only once it is active. A verified domain that Cloudflare has lost, or refused, is created again at the next check. A refusal shows Cloudflare's reason and the attempt count on the domain screen. An hourly job deletes any custom hostname that no verified domain claims, so a removal Cloudflare refused does not leave a billed hostname behind. The job deletes a hostname only after two runs in a row found it, and it deletes nothing in a run where leftovers are more than 10 or more than half of the list, because that points at an empty or wrong database.

Cloudflare's docs say traffic passes through two zones (O2O) only when the zones are in different accounts. A hostname whose zone is in the same account as `slype.link` therefore gets a Worker route on its own zone instead.

`Domain.hostname` is globally unique, so a workspace could block the real owner by adding a hostname first. A workspace that publishes its own record for a hostname that another workspace holds as `pending` takes the hostname over, as long as that row was never verified. The old row is deleted with its links, its clicks and the API keys limited to it. They are deleted rather than moved, because those links would otherwise start serving on the new owner's domain.

A row that was verified once can never be taken over, even while it is `pending`. It belongs to a real owner who lost a DNS record, and it holds their data. If a hostname really has changed hands, the old workspace must delete the domain first. A verified hostname cannot be taken over either.

### Invites

An invite is a signed link, and there is no invite table. An admin or owner picks a role, and the dashboard shows a link to copy, because a self-hosted instance has no email provider. The token holds the workspace, the role, the inviter and an expiry 7 days out, signed with `BETTER_AUTH_SECRET`. Rotating that secret ends every open invite.

An invite never matches on email. Sign-up verifies no address, so anyone could register the invited address first. Holding the link is the proof, and the link names no person.

- Only an owner can invite an owner. A link is suspended while its inviter is out of the workspace or cannot grant its role, and it works again if the inviter regains that right. Nothing records the suspension, so demoting and promoting an inviter brings their links back.
- A link works once. Accepting it writes a row to `Verification` that lasts until the link's expiry, so a member who was removed cannot rejoin with it.
- An unused link cannot be listed or revoked on its own. Removing or demoting its inviter suspends it, and only expiry ends it for good.

### Members

- An owner can change anyone and grant any role. An admin can change admins and members, and cannot grant owner. A member can only leave.
- No route removes or demotes the last owner. Every member change takes a row lock on the workspace first, then reads roles again, so two owners who demote each other at once leave one owner.
- Removing a member, or a member leaving, deletes the API keys they created in that workspace, so a copied key stops working with its person. Demoting an admin keeps their keys, because a key's scopes never exceed what a member can do.

### Link write

1. Validate the link. In cloud, scan the destination with Google Web Risk. Self-hosters can add their own key, and scanning is off by default.
2. Save the link and an `Outbox` row in one transaction.
3. A job in the app copies the change to KV every 2 seconds and retries on failure. A domain change adds its `Outbox` row after the change, and the job reads the current domain. At boot and every hour, the job reconciles KV with Postgres, writing only changed keys and deleting every other key, so a lost row cannot leave a stale value for long. Every install deletes `Outbox` rows older than a week.

### Site icons

The dashboard shows each destination's and referrer's icon. The server asks Google's favicon service for the hostname's icon, with a subdomain falling back to its registrable domain, and serves it to signed-in users from `/api/favicon`. Google sees only the hostname, never a link's path, and a viewer's browser never contacts Google. A site with no icon shows its first letter.

### Product analytics

Slype Cloud tracks dashboard use with Highseat: page views from the tracker, and typed events from the API for signups and the main actions. Self-hosted installs send nothing unless they set their own `HIGHSEAT_SITE` and `HIGHSEAT_SECRET`. The dashboard reads the site id from the API at runtime, because every install runs the same image. Events carry ids and counts, never personal data, and the redirect path never tracks.

## Failure handling

| Failure | Behavior |
|---|---|
| App or database down, cloud | The Worker serves from KV, and clicks wait in the queue |
| App down, self-hosted | Links stop until the app returns, unless `apps/edge` is deployed |
| Database down, self-hosted | Cached links work, unbuffered clicks are lost, uncached links return 503 |
| KV miss | The Worker asks the app |
| Web Risk down | Shared domain creation fails. Custom domain creation proceeds and rescans later |
| DNS removed from a domain | After two checks the domain returns to `pending`. The domain API sets `isDnsLost` so the dashboard can alert the owner, and the server logs a warning |
| Plan cap exceeded | Redirects and tracking continue, and the dashboard asks for an upgrade |
| Dead link check fails | An alert needs two failed checks. `403` and `429` count as unknown |

## Cloud plans

There is no free cloud plan. Self-hosting is the free option. Cloud has a 14-day trial.

Pricing:

| Plan | Price per month | Domains | Clicks per month | Users |
|---|---|---|---|---|
| Pro | $19 | 5 | 50,000 | 3 |
| Team | $49 | 25 | 250,000 | 10 |

Links are unlimited on both plans. Redirects keep working past the cap.

## Cancellation

Days count from the end of the paid period.

| Day | What happens |
|---|---|
| 0 | The workspace goes read-only. Redirects work, tracking stops, export stays available |
| 14 | Domains disconnect and links stop. Visitors see a plain "link unavailable" page |
| 30 | All workspace data is deleted. Paying before this date restores everything |

- Failed payment: service stays normal for 14 days while Stripe retries. The table above then starts, so links stop at day 28.
- Unpaid trial: links stop at once, and data is deleted at day 30.
- Shared domain: same timeline. Slugs on that domain are never reused.

## Abuse

Customers bring their own domains. One shared short domain, `slype.link`, sits on a separate registered domain. While cloud sign-up is invite-only, every cloud workspace can create links on it. Once billing exists, it is for paid plans only.

- Scan destinations with Google Web Risk at creation and again later. The free Safe Browsing API bans commercial use. Do not call `computeDiff`, because it moves `uris.search` calls to the $50 per 1,000 rate.
- Block nested shorteners.
- Refuse `.well-known` as a slug on every domain, and paths such as `robots.txt` on shared domains, so a link cannot answer a certificate challenge or speak for a domain.
- Refuse deleting a link or changing its slug on a shared domain. Owners archive instead, so the slug is never reused.
- Run a public report form, and handle phishing reports the same day.
- Get legal advice on Digital Services Act duties for a Polish company. They probably apply to customer domains too.

## Testing

- One contract test suite runs against both the Postgres and KV adapters. The KV run uses the real Worker in `workerd` through Miniflare, with the app on Postgres behind it.
- CI starts the Docker image with no Cloudflare env vars, loads the sign-in page, creates a link and follows its redirect.
- Importer tests use Dub fixtures, including slug collisions.
- A load test covers the redirect path before launch.

## Open items

- Copy root URL targets from the Dub dashboard, because the API returns each `_root` link with an empty URL. Root click totals do come from the API
- Dub keeps archived links redirecting and Slype does not, so decide what to do with the 2 archived links before moving their domains
- Dub forwards a visit's query string to the destination and Slype does not. Dub's analytics API is closed to these keys, so the data cannot show whether any link relies on it
- Check whether any apps create links through the Dub API
- Export Dub click history if it should be kept
