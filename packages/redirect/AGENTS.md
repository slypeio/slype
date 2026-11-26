# packages/redirect: agent guidelines

`@slype/redirect` is the redirect handler that the self-hosted server and the cloud Worker share. Read the root [`AGENTS.md`](../../AGENTS.md) first: the rules on 302, 410, clicks after the response and raw IP addresses all apply here.

It has three entry points:

- `@slype/redirect` holds the handler and the interfaces. It must stay free of Prisma, Bun and Cloudflare APIs, so a Worker can import it.
- `@slype/redirect/postgres` holds the self-hosted adapters: the link lookup with its in-memory cache, and click storage with batched inserts.
- `@slype/redirect/contract` holds the test suite that every adapter must pass.

`apps/api/src/services/redirect.ts` wires the handler to the Postgres adapters and the country lookup. The handler passes the request to the country lookup and never reads an IP itself.
