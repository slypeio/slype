# Contributing to Slype

Thanks for helping. This file covers how to run the repo, the rules the code follows, and what to check before a pull request.

For a bug or a feature request, open a [GitHub issue](https://github.com/slypeio/slype/issues). For a larger change, open an issue first, so we can agree on the approach before you write the code. Security problems go through [SECURITY.md](SECURITY.md), never a public issue.

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Run the repo

You need [Bun](https://bun.sh) 1.4.4 or newer and Docker. The repo uses Bun for everything, so don't use npm, pnpm or yarn.

```sh
bun install
cp .env.example .env
docker compose up -d     # Postgres on 127.0.0.1:6770
bun run db:deploy        # apply the migrations
bun run db:seed          # optional: demo workspaces, links and 120 days of clicks
bun run dev
```

`bun run dev` starts the API on port 6771, the dashboard on http://localhost:6773 and the marketing site on http://localhost:6775. The dashboard proxies `/api`, `/mcp` and OAuth discovery under `/.well-known/oauth-` to the API. With the seed data, sign in as `demo@example.com` with the password `demo1234`.

To run a second checkout, set `API_PORT`, `WEB_PORT` and `WWW_PORT` in its root `.env`. If you already use a custom dashboard port, move the value to `WEB_PORT`. Set `BETTER_AUTH_URL` to the dashboard URL, including the port.

## How the repo is laid out

```
apps/api            Bun server: the API, auth and redirects. It builds the Docker image, which also serves the dashboard
apps/web            React dashboard
apps/edge           Cloudflare Worker, deployed only for Slype Cloud
apps/www            The slype.io marketing site, served by a Cloudflare Worker
packages/core       Schemas and role rules that the API and the dashboard share
packages/database   Prisma schema, migrations and client
packages/redirect   The redirect handler, with no Cloudflare imports
```

The stack is Hono, oRPC, Prisma, `better-auth`, Postgres and React, with components from [`@underpin/ui`](https://www.npmjs.com/package/@underpin/ui). The dashboard talks to the API only through oRPC and never imports server code.

Each area has an `AGENTS.md` with its details. They're written for coding agents, and they're the most complete reference for people too. Before you change the scope, the data model or the redirect path, open an issue to discuss it.

## Rules that protect the product

A pull request that breaks one of these won't merge, however good the rest is.

- **Self-hosting is the default.** A fresh install needs only `DATABASE_URL` and the app's own secrets. A new integration's variables are optional, and a missing one turns its feature off instead of stopping the boot.
- **Cloudflare stays in `apps/edge` and `apps/www`.** The API, the dashboard and the redirect handler import nothing from Cloudflare, and the Docker image carries neither app.
- **Every feature is open.** Slype Cloud sells hosting only, so no feature sits behind a cloud-only code path.
- **Redirects use 302**, because browsers cache 301. A blocked link returns 410 and never shows its destination.
- **Clicks never delay a redirect.** The click is recorded after the response.
- **No raw IP addresses are stored.** The IP is used for the country lookup, then dropped.
- **The update check sends only an install id and the version.** `SLYPE_UPDATE_CHECK=off` or `DO_NOT_TRACK=1` stops it.
- **No code from Dub.**

## Code rules

CI checks all of these:

- Every package reads `process.env` only in its `env.ts`.
- A `get*` function always returns a value. A `find*` function may return `undefined` or `null`.
- Every colour comes from the `@underpin/ui` tokens.
- API names follow the [`@underpin/orpc` convention](https://github.com/underpinhq/underpin/tree/main/packages/orpc#readme), such as `links.delete` for `deleteLink`.
- No unused files, exports or dependencies.
- Comments hold no issue IDs or pull request numbers.
- `apps/web` and `apps/www` import their own files through the `~/*` alias. The other packages use relative imports.

## Before you open a pull request

Run these from the root. CI runs the same checks. On a pull request that changes only the dashboard, the Worker, the site or docs, CI runs only the affected tests.

```sh
bun install --frozen-lockfile
bun run check-types
bunx oxlint --deny-warnings .
bunx oxfmt --check .
bun run lint:checks && bun run lint:components && bun run lint:knip
bun run test
```

`lint:checks` reads only files that git tracks, so `git add` a new file first. `bun run test` needs Postgres from `docker compose up -d` and a `.env`. Without them the database tests skip and the run still passes, so read the skip count. If your change touches the Docker image, also run `bun run test:docker`.

CI also comments each pull request's changes to the public API. A breaking change fails that check until a maintainer adds the `api-breaking` label.

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), such as `fix(redirect): return 410 for a blocked link`. Git hooks check the message, then lint and format the staged files.

## Contributor license agreement

Before your first pull request can merge, you sign the [contributor license agreement](CLA.md). A bot comments on the pull request with the sentence to post, and the signature covers every later pull request too. You keep the copyright in your work. The agreement lets the project license it, so Slype can change its license later without asking every contributor again.

## License

Slype is licensed under the [AGPLv3](LICENSE).
