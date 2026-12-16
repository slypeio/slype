# apps/web: agent guidelines

The React dashboard. Vite serves it in development and proxies `/api` to `apps/api`. Read the root [`AGENTS.md`](../../AGENTS.md) first.

## File layout

```
src/main.tsx        Mounts the app
src/router.tsx      The TanStack Router instance
src/routes/         One file per route. Vite regenerates `src/routeTree.gen.ts`, which is committed
src/components/     Components, one folder per screen area
src/lib/            Everything that is not a component: queries, schemas, formatters, the oRPC client
public/             Favicons, app icons and the web app manifest, served at the site root
```

The logo, the favicons and the app icons come from the Figma file "Slype · Brand" (`1dsJFaymKGjijuiXbUlIKm`). Change them there first, then export the files again: never edit one here by hand. `components/logo.tsx` draws the logo inline: the top half of the symbol takes the brand accent (`fill-brand`) and the rest takes the text colour, so both follow the theme.

The signed-out pages draw the brand's cut field (page 40 of the same file) behind the logo, in `components/auth-field.tsx`: an SVG pattern tile of two half-discs, faded by two masks. Its geometry lives in that file and in the Figma guide, so a change to one goes to the other.

The brand accent, Slype's persimmon, lives in `src/app.css`, which sets the `@underpin/ui` brand tokens (`--color-brand`, `-ink`, `-subtle`, `-on`). It is the only file where the `colors` check allows a colour literal, because the product's accent has to be defined somewhere.

The dashboard talks to the API only through oRPC. `src/lib/api.ts` builds the client from the `AppRouter` type in `api/orpc`. Import only types from the API, and shared schemas and role rules from `@slype/core`. Oxlint fails on a value import from `api/orpc`, because it would pull server code into the browser bundle.

## The UI package

The components come from `@underpin/ui`, installed from npm. Its source lives in [`underpinhq/underpin`](https://github.com/underpinhq/underpin), so a fix to a component goes there and reaches Slype in a new release. `apps/web/tsconfig.json` covers all of `src` and `vite.config.ts`, and `check-types` runs it everywhere, CI included.

Mount the form inside `DialogContent` so reopening the dialog resets the fields.

## Code rules

CI checks each of these rules, so a change that breaks one fails there.

- **Formatting a figure or date**: every `Intl` formatter and every `@underpin/utils` formatter lives in `src/lib/dates.ts` or `src/lib/stats.ts`. Other code calls the functions there, such as `formatCount`. The `intl` check in `bun run lint:checks` and an Oxlint rule enforce this.
- **Component layout**: `src/components/<area>/` holds one screen area's components, and a component two areas share sits in `components/` itself. A component file exports only components and types, and everything else goes in `lib/`. `lib/` holds code that renders nothing, so it imports no component and nothing from `@underpin/ui`. A `.ts` file in `components/` is one that needs `@underpin/ui` but renders nothing, such as `links/link-table.ts`. `bun run lint:components` enforces this.
- **Hosts**: the dashboard loads nothing from a third-party host. The `hosts` check in `bun run lint:checks` fails on an absolute URL in `src`, except in a `placeholder`, an `href` or a `.invalid` address.
- **Favicons**: load a site's icon from `/api/favicon?hostname=` through `Favicon` from `@underpin/ui/favicon`, with the URL from `getFaviconUrl`. Never point an `<img>` at a destination's own host or at Google directly: the server proxies Google, so a viewer's browser never contacts it.
- **Country data**: any page that shows country data credits DB-IP with a link to `https://db-ip.com`, as its CC BY 4.0 license requires.

## Analytics

`useAnalytics` in `src/lib/analytics.ts` loads the Highseat tracker for page views, but only when `instance/get` names a `highseatSite`, so a self-hosted install loads nothing by default. Never read a site id from a Vite variable: every install runs the same image. It calls `identify` with the user id, and the not-found page sends `404`. Every other event comes from the API. The tracker keeps only the query params in `ALLOWED_PARAMS` in `src/lib/tracker.ts` (its `allowParams` option), plus the campaign tags Highseat always keeps, and `scrubEvent` hides invite tokens in paths. A new param reaches Highseat only once it is added there, so add only ids, numbers and enums, never free text.

## Routes and queries

The dashboard uses TanStack Router and Query.

Stats screens live at `/stats`, `/links/$linkId` and `/domains/$domainId/stats`, and they take an optional `days` search param. Their route files end the first segment with `_` (`links_.$linkId.tsx`), so they stay full pages whatever `links` or `domains` routes exist beside them. Link to them from any screen.

The routes under `/settings/domains` redirect to `/domains` and `/domains/$domainId` to keep bookmarks working.

A route's `loader` warms its page's queries and is never awaited, so a click navigates at once. The loader and the page must build the same query, so stats pages take theirs from `src/lib/stats-queries.ts`. A loader reads the workspace with `findActiveWorkspace`. Prefetch nothing the caller's role cannot read: a refused prefetch reloads the workspace list.

Every list renders through the table parts of `@underpin/ui`. A table with column names is a `DataTable`, and its columns live in the route that shows it. A list without column names, such as the members list, uses `Table` with `layout="list"`. A row opens its record through `getRowHref` and `RouterRowLink`. For a `DataTable`, use `createDataTableActionsColumn` to render a `TableActionsMenu` with a label that names the row. The helper wraps the menu in `TableActionsCell`. A failed load shows `TableMessage kind="error"` with `onRetry`. A list the API pages is a `RouterPagedDataTable`, which draws the loading rows, the paged footer and the error, filtered and empty messages from its query. It decides "filtered" from the table search's `readFilters`, so a filter the workspace cannot match (an old `?tagId=`) drops out there. A paged list keeps its page in `?page=`, 1-based and left out on page 1, and a new filter goes back to page 1.

A `Tooltip` opens on hover and focus alone. Text that a phone must reach goes on a `HintBadge`, which also opens on a tap.

Read the current workspace with `useCurrentWorkspace` and pass its `id` to procedures. After a mutation that changes what a route guard reads, invalidate with `refetchType: "all"`: a plain invalidation skips a query no mounted component observes, and the guard then reads the old answer.
