# apps/web: agent guidelines

The React dashboard. Vite serves it in development and proxies `/api` to `apps/api`. Read the root [`AGENTS.md`](../../AGENTS.md) first.

## File layout

```
src/main.tsx        Mounts the app
src/router.tsx      The TanStack Router instance
src/routes/         One file per route. Vite regenerates `src/routeTree.gen.ts`, which is committed
src/components/     Components, one folder per screen area
src/lib/            Everything that is not a component: queries, schemas, formatters, the oRPC client
scripts/            `check-web-types.ts`, the type check of the screens
```

The dashboard talks to the API only through oRPC. `src/lib/api.ts` builds the client from the `AppRouter` type in `api/orpc`. Import only types from the API, and shared schemas and role rules from `@wend/core`. Oxlint fails on a value import from `api/orpc`, because it would pull server code into the browser bundle.

## The UI link and the type check

The root `postinstall` script links `~/sites/highseat/packages/ui` into `apps/web/node_modules/@dirstack/ui`, and it skips the link when that folder is missing. CI has no link, so the code splits in two:

- **`apps/web/tsconfig.json`** covers `src/lib`, `scripts` and `vite.config.ts`, and it runs in CI. Keep `src/lib` free of `@dirstack/ui` imports. Tests of dashboard code belong there too.
- **`apps/web/src/tsconfig.json`** covers all of `src`. `check-types` runs it only when the link exists, and prints a warning when it skips it. Turbo never caches this task, because it does not hash the linked package.

The linked package resolves its imports from the Highseat checkout. A dependency that holds module state and is shared with the app must be in `resolve.dedupe` in `vite.config.ts`.

## Code rules

CI checks each of these rules, so a change that breaks one fails there.

- **Formatting a figure or date**: every `Intl` formatter and every `@dirstack/utils` formatter lives in `src/lib/dates.ts` or `src/lib/stats.ts`. Other code calls the functions there, such as `formatCount`. `bun run lint:intl` and an Oxlint rule enforce this.
- **Component layout**: `src/components/<area>/` holds one screen area's components, and a component two areas share sits in `components/` itself. A component file exports only components and types, and everything else goes in `lib/`. `lib/` imports no component and nothing from `@dirstack/ui`, because CI type checks it without the link. A `.ts` file in `components/` is one that needs `@dirstack/ui` but renders nothing, such as `form.ts`. `bun run lint:components` enforces this.
- **Hosts**: the dashboard loads nothing from a third-party host. `bun run lint:hosts` fails on an absolute URL in `src`, except in a `placeholder`, an `href` or a `.invalid` address.
- **Favicons**: load a site's icon from `/api/favicon?hostname=` through the favicon component. Never point an `<img>` at a destination's own host or at a third party such as Google.
- **Country data**: any page that shows country data credits DB-IP with a link to `https://db-ip.com`, as its CC BY 4.0 license requires.

## Routes and queries

The dashboard uses TanStack Router and Query.

Stats screens live at `/stats`, `/links/$linkId/stats` and `/domains/$domainId/stats`, and they take an optional `days` search param. Their route files end the first segment with `_` (`links_.$linkId.stats.tsx`), so they stay full pages whatever `links` or `domains` routes exist beside them. Link to them from any screen.

A route's `loader` warms its page's queries and is never awaited, so a click navigates at once. The loader and the page must build the same query, so stats pages take theirs from `src/lib/stats-queries.ts`. A loader reads the workspace with `findActiveWorkspace`. Prefetch nothing the caller's role cannot read: a refused prefetch reloads the workspace list.

A `Tooltip` opens on hover and focus alone. Text that a phone must reach goes on a `HintBadge`, which also opens on a tap.

Read the current workspace with `useCurrentWorkspace` and pass its `id` to procedures. After a mutation that changes what a route guard reads, invalidate with `refetchType: "all"`: a plain invalidation skips a query no mounted component observes, and the guard then reads the old answer.
