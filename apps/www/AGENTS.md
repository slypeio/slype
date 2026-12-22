# apps/www: agent guidelines

The marketing site at `slype.io`. TanStack Start prerenders every page to a file, and a Cloudflare Worker serves the files and one route. Self-hosted installs never build or run it, and the Docker image carries none of it. Read the root [`AGENTS.md`](../../AGENTS.md) first.

## File layout

```
src/routes/          One file per page. Vite regenerates `src/routeTree.gen.ts`, which is committed
src/components/      The page's sections and the parts they share
src/lib/             Everything that renders nothing: links, `cn`, the waitlist and update check handlers
src/assets/          The screenshots, served through Vite with a hash in the name
src/worker.ts        The Worker: `/api/waitlist`, `/api/update-check`, and the prerendered files for everything else
wrangler.jsonc       The Worker's config, with the list of its optional secrets
```

The favicons come from `apps/web/public`, which is this app's `publicDir`. `email-wordmark-ink.png` there is the logo that emails about Slype load from `slype.io`, so no code in this repo refers to it. `components/logo.tsx` is a copy of the dashboard's, and `src/styles.css` repeats the brand tokens from `apps/web/src/app.css`. Both follow the "Slype · Brand" Figma file, so a change there goes to both apps.

## Type

Every text element takes one `text-site-*` class from the type scale in `src/styles.css`. Each class sets the size, line height, tracking and weight together, so a component adds no `leading-*`, `tracking-*` or `font-semibold` of its own. A role that changes size on a phone uses its `-mobile` step under `md`, as in `text-site-heading-mobile md:text-site-heading`. Pick the class by role, not by looks: `note` for small text that may wrap, `small` for one line, `body-card` inside a card.

A new size goes in `SITE_TEXT_SIZES` in `src/lib/variants.ts` too, or `cn` reads it as a colour and drops it next to a `text-ink*` class. A test fails when the two lists differ. Import `cn` and `variants` from `~/lib/variants`, never from `@underpin/ui/variants`. The feature cards' mocks keep the dashboard's sizes, since they copy its UI.

## Components

The site draws its own `Button`, `ButtonLink`, `Input` and `CopyButton`, sized for a landing page and set on the type scale. From `@underpin/ui` it takes only `tokens.css` (the theme and base rules, without the component library), icons, the `icon()` helper, the `useClipboard` hook and the merge config. A change made for the dashboard's dense controls does not move the page, and Tailwind generates only the classes the site uses. Importing `@underpin/ui/styles.css` or a component would bring the whole library's classes back.

## How it is served

- **The site is static.** `vite build` renders `/` and `/404` to `dist/client`. A link to a section, such as `/#cloud`, is the same page, so the prerender skips it and keeps it out of the sitemap. Server functions and loaders do nothing in production: only the Worker runs per request.
- **The Worker runs for `/api/*`** (`run_worker_first` in `wrangler.jsonc`) **and for a path with no file.** Every other request is a file. The Worker answers the waitlist route, the update check and the Highseat proxy path, and gives every other path `404.html` with a 404 status. `www.slype.io` redirects to the apex through a Cloudflare redirect rule, outside this repo.
- **Every setting is optional.** The waitlist form renders only when the build has `VITE_TURNSTILE_SITE_KEY`. The Worker answers `/api/waitlist` only when `CHUTE_URL`, `CHUTE_API_KEY`, `CHUTE_WORKSPACE` and `TURNSTILE_SECRET_KEY` are all set, and 404 otherwise. Without any of them, a fork builds and serves the whole page with GitHub buttons in place of the form.

## Tracking

The site counts visits with Highseat, through the `highseat` package, in the Highseat site that will also count the cloud dashboard. `<Highseat />` in `src/routes/__root.tsx` loads the tracker when the build has `VITE_HIGHSEAT_SITE`. With `VITE_HIGHSEAT_PATH` too, it loads from the site's own proxy path, which the Worker hands to `highseat/proxy`. The proxy reads the same path from the Worker's `HIGHSEAT_PATH` variable and the site secret from the `HIGHSEAT_SECRET` secret, set with `wrangler secret put`. Without either one the path answers 404. CI's `site` job takes the id from the `VITE_HIGHSEAT_SITE` variable of the `production` environment and the path from its `HIGHSEAT_PATH` variable, and passes the path to the build and to `wrangler deploy --var`. A fork sets none of them and loads no tracker.

## The waitlist

`src/lib/waitlist.ts` checks the Turnstile token, then subscribes the address to the `cloud-waitlist` topic of Slype's Chute workspace through `@underpin/email/chute`, with double opt-in. It sends the user agent and the page as consent evidence, and never an IP address, to Chute or to Turnstile. An address that unsubscribed gets the same answer as a new one, so the form never tells whether an address is on the list. `src/lib/waitlist-path.ts` holds the path apart from the handler, so the browser bundle leaves the Chute client out.

To run the form locally, put the settings in `apps/www/.env`, which both `vite dev` and `wrangler dev` read. Cloudflare's test keys pass every check: site key `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA`. Point `CHUTE_URL` at a local Chute or a stub. `vite dev` answers the route with the same handler as the Worker. `bun run build`, then `bun run preview`, runs the built site in `workerd` through Wrangler.

## The update check

Release images of Slype post `{ installId, version }` to `/api/update-check` once a week (`docs/self-hosting.md`). `src/lib/update-check.ts` checks both fields, then passes only them to `UpdateChecks`, a Durable Object with SQLite storage. Its `install` table keeps one row per install id, with the version and the days it was first and last seen, so the count is the number of rows seen in the last 8 days. It never stores an IP address or a header. The answer names the newest GitHub release, which the object reads from the `releases/latest` redirect at most once an hour. `wrangler deploy` creates the object from the `migrations` in `wrangler.jsonc`, so nothing is set up by hand. To read the count, open the namespace's Data Studio in the Cloudflare dashboard, enter the object name `installs`, and run the query in the class comment.

## What the page may say

- **Only what `main` ships.** A feature joins the page when it merges, not when it is planned. Prices and a free trial stay off the page until cloud billing ships.
- **Every privacy fact is a rule in the root `AGENTS.md`**, so the page stays true as the code changes. Change the rule and the fact together.
- **Screenshots come from the seeded demo workspace** (`bun run db:seed`, Ferrowly), at 2880 by 1800, saved as WebP at full and half size, in light and dark. A screenshot that shows country data needs the DB-IP credit on the page.
- **The Compose snippet repeats the README's quickstart.** Change both together.

## Commands

- `bun run --cwd apps/www dev`: the site on `WWW_PORT`, 6775 by default. `bun run dev` at the root starts it with the other apps.
- `bun run --cwd apps/www build`: prerenders the site. CI runs it.
- `bun run --cwd apps/www deploy`: builds and deploys the Worker. CI's `site` job runs it on every push to `main` that changes the site, so nobody needs to run it by hand. The form's site key is the `VITE_TURNSTILE_SITE_KEY` variable of the `production` environment.
