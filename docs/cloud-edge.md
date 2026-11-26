# The cloud Worker

The cloud version serves short links from `apps/edge`, a Cloudflare Worker. The app and dashboard run on their own server, at `app.slype.io`. The Worker answers every short-link hostname: the shared `slype.link` and each customer's custom domain. Self-hosted installs skip this guide and need no Cloudflare account.

## How a redirect works

1. A visitor opens `https://go.acme.com/launch`. The hostname's CNAME points at the `slype.link` zone, so Cloudflare runs the Worker.
2. The Worker reads the domain and the link from KV and answers with the shared handler from `@slype/redirect`: 302 for an active link, 410 for a blocked one, 404 for an unknown one, and the domain's root or 404 URL where it has one.
3. On a KV miss the Worker asks the app at `APP_URL/api/edge/*`, answers, then writes the answer to KV for 5 minutes. A miss is cached too.
4. After the response, the Worker puts the click on the `slype-clicks` queue. The country comes from Cloudflare's request data. The Worker never reads the visitor's IP address.
5. The queue's consumer, the same Worker, posts each batch to `APP_URL/api/edge/clicks`, and the app stores it in Postgres through the same code as self-hosted clicks. A failed batch retries after 60 seconds, up to 10 times, then goes to `slype-clicks-dead`. Each click carries an ID, so a batch delivered twice is stored once.

The app keeps KV current. Every link write already adds a row to `Outbox` in its transaction, and every domain change adds one after it. A job in the app copies those rows to KV every 2 seconds through Cloudflare's API. At boot and every hour, it rewrites all of KV from Postgres and deletes every other key, so a lost or failed row cannot leave a stale value for long. Without the Cloudflare variables, the job does not run and the app behaves as a self-hosted one.

When the app is down, the Worker keeps serving every link in KV, and clicks wait in the queue. A link missing from KV answers 503 until the app returns.

## KV keys

| Key | Value |
|---|---|
| `go.acme.com` | The domain: ID, hostname, verification status, root URL and 404 URL |
| `go.acme.com/launch` | The link: ID, domain ID, destination and status |
| `go.acme.com/#<sha256>` | A link whose key would pass KV's 512-byte limit |

Hostnames and slugs are lowercase. A key filled after a miss holds `null`. The Worker ignores a link whose domain ID differs from the domain's, so a key left from a deleted domain can never serve on a new owner's domain with the same hostname. `@slype/redirect/edge` defines the format for both sides.

## Resources to create

The first deploy needs these once. Run the `wrangler` commands from `apps/edge`, signed in with `bunx wrangler login`.

1. Put `slype.link` on Cloudflare and subscribe the account to Workers Paid. Queues need it.
2. Create the KV namespace with `bunx wrangler kv namespace create slype-links`, and put the ID it prints in `wrangler.jsonc` under `kv_namespaces`.
3. Create both queues: `bunx wrangler queues create slype-clicks` and `bunx wrangler queues create slype-clicks-dead`.
4. Generate the shared secret with `openssl rand -base64 32`. Set it on the Worker with `bunx wrangler secret put EDGE_API_SECRET`, and as `EDGE_API_SECRET` on the app.
5. Create an API token with the account's **Workers KV Storage: Edit** permission. Set the app's `CLOUDFLARE_KV_ACCOUNT_ID`, `CLOUDFLARE_KV_API_TOKEN` and `CLOUDFLARE_KV_NAMESPACE_ID`.
6. Set up Cloudflare for SaaS on the zone, as [`custom-domains.md`](custom-domains.md) describes, so custom hostnames reach the Worker.
7. Deploy with `bun run --cwd apps/edge deploy`. `wrangler.jsonc` adds the `*/*` route on `slype.link`.
8. With the app's variables set, restart the app. Its first sync rewrites all of KV. To fill KV before that, run `bun run --cwd apps/api kv:backfill` with the same variables.

`APP_URL` in `wrangler.jsonc` is `https://app.slype.io`. It must not be a hostname in the `slype.link` zone, or the Worker's route would catch its own requests to the app.

## Routing custom hostnames

The route `*/*` on `slype.link` catches every request that enters the zone, including custom hostnames that Cloudflare for SaaS sends to the zone's fallback origin. A customer's `go.acme.com` CNAME to the zone's CNAME target is therefore enough, with no route per hostname. The Worker passes `/.well-known/acme-challenge/*` and `/.well-known/pki-validation/*` on to Cloudflare unchanged, so hostname and certificate validation still work.

A hostname in a zone on the same Cloudflare account does not route through the SaaS zone. Give that zone its own route to the Worker, such as `go.example.com/*`, and keep its record proxied.

## Variables

| Where | Name | Value |
|---|---|---|
| Worker, `wrangler.jsonc` | `APP_URL` | `https://app.slype.io` |
| Worker, secret | `EDGE_API_SECRET` | The shared secret |
| App | `EDGE_API_SECRET` | The same secret. Unset, `/api/edge/*` answers 404 |
| App | `CLOUDFLARE_KV_ACCOUNT_ID` | The Cloudflare account ID |
| App | `CLOUDFLARE_KV_API_TOKEN` | The token with **Workers KV Storage: Edit** |
| App | `CLOUDFLARE_KV_NAMESPACE_ID` | The ID of `slype-links` |

The three `CLOUDFLARE_KV_*` variables work together. With only some of them set, the app logs a warning and leaves KV alone.

## Costs and limits

Expected traffic is about 530 redirects a day, up to 1,000. Each redirect reads KV once or twice and sends one queue message. A batch waits up to 30 seconds and holds up to 100 clicks, so the app sees a few requests a minute at most. All of that fits well inside the Workers Paid allowance. KV takes about 60 seconds to show a write in every location, so an edit or a block reaches every visitor within about a minute.

## Tests

`apps/edge` runs the real Worker in `workerd` through Miniflare, with a local KV namespace and queue, under `bun test`. `src/cloud.test.ts` runs it against the real app on its own Postgres database: a link created and edited through the API reaches KV, and a click reaches Postgres through the queue. `src/contract.test.ts` runs the shared redirect contract against the KV lookup and the queue. CI also runs `bun run --cwd apps/edge bundle`, which bundles the Worker the way `wrangler deploy` does, with no account.
