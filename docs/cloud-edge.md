# The cloud Worker

The cloud version serves short links from `apps/edge`, a Cloudflare Worker. The app and dashboard run on their own server, at `app.slype.io`. The Worker answers every short-link hostname: the shared `slype.link` and each customer's custom domain. Self-hosted installs skip this guide and need no Cloudflare account.

## How a redirect works

1. A visitor opens `https://go.acme.com/launch`. The hostname's CNAME points at the `slype.link` zone, so Cloudflare runs the Worker.
2. The Worker reads the domain and the link from KV and answers with the shared handler from `@slype/redirect`: 302 for an active link, 410 for a blocked one, 404 for an unknown one, and the domain's root or 404 URL where it has one.
3. On a KV miss the Worker asks the app at `APP_URL/api/edge/*`, answers, then writes a found answer to KV for 60 seconds, the shortest TTL KV allows, under the link's own key only. A visit that matched in another non-ASCII case is not cached, because the sync would never update that key. A "not found" answer stays in the isolate's memory for 10 seconds and never reaches KV, so a scan of random slugs costs no KV writes.
4. After the response, the Worker puts the click on the `slype-clicks` queue. The country comes from Cloudflare's request data. The Worker never reads the visitor's IP address.
5. The queue's consumer, the same Worker, posts each batch to `APP_URL/api/edge/clicks`, and the app stores it in Postgres through the same code as self-hosted clicks. Each click carries an ID, so a batch delivered twice is stored once. The app keeps every valid click in a batch: it empties a bad country, cuts a long field, and drops only a click with no valid ID, domain or time.

When the app cannot be reached or answers 5xx, each message retries after 1 minute, then twice as long after each try, up to 6 hours. The 20 retries cover about 3 days. A message that outlasts them moves to `slype-clicks-dead`, which the same Worker consumes with the same code and up to 100 more retries, so it replays on its own once the app is back. The dead-letter queue keeps a message up to 14 days, so a click is lost only after an outage that long. Only a 400 or 413 drops the batch, with a warning: the app read the body and refused it, so a retry would fail the same way. Every other answer retries, including a 401 or 404 while `EDGE_API_SECRET` is being rotated, and a 408 or 429 from a proxy.

The app keeps KV current. Every link write already adds a row to `Outbox` in its transaction, and every domain change adds one after it. A job in the app copies those rows to KV every 2 seconds through Cloudflare's API. A row that fails 5 times is parked, so later rows keep flowing. The job runs on pg-boss, and after a failure it waits from 2 seconds up to 5 minutes before it tries again.

At boot, every hour, and as soon as a row is parked, the job reconciles KV with Postgres. After a failed reconcile it waits 5 minutes, even with parked rows, because during a KV outage every row parks. Each key's KV metadata holds a hash of its value, so the reconcile lists the keys, writes only those whose value changed, deletes every key Postgres does not have, and marks the parked rows done. A lost, failed or parked row therefore cannot leave a stale value for more than an hour.

Without the Cloudflare variables the job does not run and the app behaves as a self-hosted one. Every install deletes `Outbox` rows older than a week, so a self-hosted install, which never processes them, keeps at most a week of rows.

When the app is down, the Worker keeps serving every link in KV, and clicks wait in the queue. A link missing from KV answers 503 until the app returns.

## KV keys

| Key | Value |
|---|---|
| `go.acme.com` | The domain: ID, hostname, verification status, root URL and 404 URL |
| `go.acme.com/launch` | The link: ID, domain ID, destination and status |
| `go.acme.com/#<sha256>` | A link whose key would pass KV's 512-byte limit |

Keys lowercase ASCII letters only, because Postgres's `citext` folds other letters only under some locales: two slugs it keeps apart, such as `Żółw` and `żółw`, never share a key. A visit that differs from its link only in a non-ASCII letter's case misses KV, and the app finds the link. A key the app writes carries `{ "hash": "<16 hex digits>" }` as metadata, and a key the Worker filled has none, so the next reconcile writes it once with a hash. The Worker ignores a link whose domain ID differs from the domain's, so a key left from a deleted domain can never serve on a new owner's domain with the same hostname. `@slype/redirect/edge` defines the format for both sides.

## Resources to create

The first deploy needs these once. Run the `wrangler` commands from `apps/edge`, signed in with `bunx wrangler login`.

1. Put `slype.link` on Cloudflare and subscribe the account to Workers Paid. Queues need it.
2. Create the KV namespace with `bunx wrangler kv namespace create slype-links`, and put the ID it prints in `wrangler.jsonc` under `kv_namespaces`.
3. Create both queues: `bunx wrangler queues create slype-clicks` and `bunx wrangler queues create slype-clicks-dead --message-retention-period-secs 1209600`. The second keeps a message 14 days, the longest Queues allows.
4. Generate the shared secret with `openssl rand -base64 32`. Set it on the Worker with `bunx wrangler secret put EDGE_API_SECRET`, and as `EDGE_API_SECRET` on the app.
5. Create an API token with the account's **Workers KV Storage: Edit** permission. Set the app's `CLOUDFLARE_KV_ACCOUNT_ID`, `CLOUDFLARE_KV_API_TOKEN` and `CLOUDFLARE_KV_NAMESPACE_ID`.
6. Set up Cloudflare for SaaS on the zone, as [`custom-domains.md`](custom-domains.md) describes, so custom hostnames reach the Worker.
7. Deploy with `bun run --cwd apps/edge deploy`. After that, CI deploys it, as the next section describes. `wrangler.jsonc` adds the consumers of both queues. It lists no routes, so a deploy leaves the routes from step 6 as they are.
8. Set `SHARED_DOMAINS=slype.link` on the app, so the app creates the shared domain at boot and every workspace can create links on it.
9. With the app's variables set, restart the app. Its first sync rewrites all of KV. To fill KV before that, run `bun run --cwd apps/api kv:backfill` with the same variables.

`APP_URL` in `wrangler.jsonc` is `https://app.slype.io`. It must not be a hostname in the `slype.link` zone, or the Worker's route would catch its own requests to the app.

## Deploys

The `release` job in `.github/workflows/ci.yml` deploys Slype Cloud on every push to `main`, after the `check` and `docker` jobs pass. It runs only in `slypeio/slype`, never in a fork, and in the `production` environment, which holds its secrets and only `main` may deploy to. A manual run of the workflow on `main` does the same. A run releases only while its commit is still the head of `main`, so a newer push takes over from an older one.

1. CI's `docker` job builds the image with the commit as its `REVISION` build argument, tests it and pushes it as `ghcr.io/slypeio/slype:<sha>`. Once the `check` job has passed too, the `release` job tags that same image `main`. `latest` belongs to version releases.
2. It calls Dokploy's `application.deploy` for the app named by the `DOKPLOY_APPLICATION_ID` variable, with the `DOKPLOY_URL` and `DOKPLOY_API_KEY` secrets. Dokploy pulls `main` and restarts the app.
3. It polls `https://app.slype.io/api/health` until `revision` is this commit, for up to 15 minutes. A failed deploy fails the job there, before the Worker deploys.
4. It deploys the Worker with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, and tags the new Worker version with the commit. The Worker deploys only when `apps/edge`, `packages/redirect` or `bun.lock` changed since the newest tagged version.

The app goes first, because the Worker calls the app's `/api/edge/*` routes.

To roll back the app, set the Dokploy app's image to an older `ghcr.io/slypeio/slype:<sha>` tag and deploy it. Set it back to `main` before the next release, or CI's deploy keeps the old image running and the job times out. To roll back the Worker, run `bunx wrangler rollback` from `apps/edge`, which returns to the previous version, or pass a version ID from `bunx wrangler versions list`. The next CI deploy of the Worker replaces the rollback.

## Routing custom hostnames

The route `*/*` on `slype.link` catches every request that enters the zone, including custom hostnames that Cloudflare for SaaS sends to the zone's fallback origin ([Workers as your fallback origin](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/advanced-settings/worker-as-origin/)). A customer's `go.acme.com` CNAME to the zone's CNAME target is therefore enough, with no route per hostname.

For HTTP validation, Cloudflare serves the certificate authority's token "at our edge", because the hostname's CNAME resolves to Cloudflare ([HTTP validation](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/security/certificate-management/issue-and-validate/validate-certificates/http/)). The docs do not say whether that happens before a Worker route runs. So the Worker passes `/.well-known/acme-challenge/*` and `/.well-known/pki-validation/*` on with `fetch(request)` rather than answering 404, and a request a Worker sends to its own hostname goes past the Worker to the zone's origin side, where Cloudflare can answer it. No test can show this without a real zone. The first custom hostname whose certificate turns active confirms it.

A hostname in a zone on the same Cloudflare account does not route through the SaaS zone. Give that zone its own route to the Worker, such as `go.example.com/*`, and keep its record proxied. Add the route in the Cloudflare dashboard, as with `*/*`. Never add a `routes` list to `wrangler.jsonc`: with one, `wrangler deploy` replaces every route of the Worker with that list, and a dashboard route disappears while its record stays proxied.

## Variables

| Where | Name | Value |
|---|---|---|
| Worker, `wrangler.jsonc` | `APP_URL` | `https://app.slype.io` |
| Worker, secret | `EDGE_API_SECRET` | The shared secret |
| App | `EDGE_API_SECRET` | The same secret. Unset, `/api/edge/*` answers 404 |
| App | `CLOUDFLARE_KV_ACCOUNT_ID` | The Cloudflare account ID |
| App | `CLOUDFLARE_KV_API_TOKEN` | The token with **Workers KV Storage: Edit** |
| App | `CLOUDFLARE_KV_NAMESPACE_ID` | The ID of `slype-links` |
| App | `SHARED_DOMAINS` | `slype.link`, the domain every workspace can create links on |

The three `CLOUDFLARE_KV_*` variables work together. With only some of them set, the app logs a warning and leaves KV alone.

## Costs and limits

Expected traffic is about 530 redirects a day, up to 1,000, so about 30,000 a month at most. The figures below come from Cloudflare's [KV pricing](https://developers.cloudflare.com/kv/platform/pricing/), [Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/) and [Queues limits](https://developers.cloudflare.com/queues/platform/limits/) pages, read on 2026-11-26.

| Item | Use per month | Workers Paid includes | Price beyond |
|---|---|---|---|
| KV reads | Up to 60,000: one or two per redirect | 10 million | $0.50 per million |
| KV writes | One per link or domain change, plus one per key the Worker fills after a hit | 1 million | $5.00 per million |
| KV list requests | About 720: one per reconcile per 1,000 keys | 1 million | $5.00 per million |
| KV deletes | One per deleted link or domain | 1 million | $5.00 per million |
| Queue operations | About 90,000: a click is 1 write, 1 read and 1 delete | 1 million | $0.40 per million |

Each retry of a queue message costs one more read. A reconcile of unchanged data writes nothing, so its cost is the list requests. KV takes about 60 seconds to show a write in every location, so an edit or a block reaches every visitor within about a minute.

Queues allows 100 retries and a 24-hour delay per message, and keeps a message up to 14 days. A batch holds at most 100 messages.

## Tests

`apps/edge` runs the real Worker in `workerd` through Miniflare, with a local KV namespace and queue, under `bun test`. `src/cloud.test.ts` runs it against the real app on its own Postgres database: a link created and edited through the API reaches KV, and a click reaches Postgres through the queue. `src/contract.test.ts` runs the shared redirect contract against the KV lookup and the queue. CI also runs `bun run --cwd apps/edge bundle`, which bundles the Worker the way `wrangler deploy` does, with no account.
