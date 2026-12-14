# apps/edge: agent guidelines

The Cloudflare Worker that serves short links in the cloud version. Self-hosted installs never deploy it. Read the root [`AGENTS.md`](../../AGENTS.md) first, and [`docs/cloud-edge.md`](../../docs/cloud-edge.md) for how it fits with the app and what a deploy needs.

## File layout

```
src/index.ts        The Worker: `fetch` serves redirects and `queue` forwards clicks
src/env.ts          The bindings that `wrangler.jsonc` declares
src/kv-lookup.ts    The link lookup: KV first, then the app, then the answer back into KV
src/clicks.ts       Click storage on the queue, the queue consumer and the country lookup
src/app-client.ts   The only code that calls the app's `/api/edge/*` routes
src/test-*.ts       Test helpers: the Worker in Miniflare, and a KV store over its binding
wrangler.jsonc      The Worker's config: KV namespace, queue and consumer. No routes, see `docs/cloud-edge.md`
```

## Rules

- This is the only workspace that imports Cloudflare packages. Shared logic belongs in `@slype/redirect`, and the KV key and value format in `@slype/redirect/edge`, because the app writes the same keys.
- The Worker reads the country from `request.cf` and never reads `CF-Connecting-IP` or any other address header. A click message has no IP field.
- Clicks go on the queue through the handler's `waitUntil`, after the response.
- A found answer the Worker fills into KV expires after 60 seconds, the shortest TTL KV allows. Values the app writes never expire, because the app's sync deletes them. A "not found" answer stays in the isolate's memory for 10 seconds and never reaches KV, so random slugs cannot turn into KV writes.
- The queue consumer retries a failed message with a growing delay (`getRetryDelay` in `src/clicks.ts`) and drops a batch only when the app answers 400 or 413. A 401, 404, 408 or 429 retries, so rotating the secret loses no clicks. It also consumes `slype-clicks-dead`, so clicks that outlasted the main queue's retries replay on their own.
- `compatibility_date` in `wrangler.jsonc` and in `src/test-worker.ts` stay equal. Miniflare refuses a date newer than its `workerd` release.

## Tests

The tests run the bundled Worker in `workerd` through Miniflare under `bun test`. In `src/test-worker.ts`, `visit` calls `fetch` on the proxy returned by `await miniflare.getWorker()`. The proxy keeps visits local and preserves the original hostname. Under Bun, `dispatchFetch()` tries to resolve the test hostname.

`src/cloud.test.ts` and `src/contract.test.ts` also start the real app from `api/testing` on its own Postgres database, so they skip without `DATABASE_URL`. Nothing in the tests reaches Cloudflare.

`bun run --cwd apps/edge bundle` bundles the Worker the way `wrangler deploy` does, with no account. CI runs it. `bun run --cwd apps/edge deploy` deploys. CI deploys Slype Cloud's Worker from `main`, so contributors never run it.
