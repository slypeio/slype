# Importing from Dub

The importer reads your Dub workspaces through Dub's API and saves their domains, tags and links in Wend. It only sends `GET` requests, so it changes nothing on Dub. Dub stays live until you move DNS.

Each Dub API key belongs to one workspace, so you need one key per workspace. Create a read-only key in each workspace's settings. Wend uses the key for that request and never stores it.

## What comes across

| From Dub | In Wend |
|---|---|
| Workspace name and slug | A workspace, with you as its owner |
| Domain | A `pending` domain with its not found URL |
| Link | A link with its slug, destination, title, comments and created date |
| Lifetime link clicks | `Link.importedClicks` |
| Tag | A tag, without its color |
| `_root` row | `Domain.importedClicks`, and the root URL if Dub returns one |

A domain Dub owns, such as `git.new`, is skipped and listed in the report. So is a hostname that another Wend workspace holds.

Imported clicks are lifetime totals. They have no dates, so they count towards a link's total and never appear in a date range.

## Preview the import

A dry run writes nothing, and the database refuses a write if one reaches it. It needs `DATABASE_URL`, because it compares Dub's data with what Wend already holds.

```sh
DUB_API_KEYS=dub_first,dub_second bun run import:dub
```

The report lists each domain, then every link that needs your attention. It holds slugs and counts, and no destinations. To compare one Dub workspace with a Wend workspace you already imported into, pass one key and that workspace's slug:

```sh
DUB_API_KEYS=dub_first bun run import:dub --workspace acme
```

Without `--workspace`, the preview treats every hostname already in Wend as held by someone else.

## Run the import

Saving goes through the running server, because only the server can clear its redirect cache. Sign in as a workspace admin, then send these two requests with your session cookie, once per Dub workspace. The first creates the workspace, and the second saves the import. Leave out `dryRun` to preview one workspace the same way.

```sh
curl https://app.acme.com/api/rpc/imports/createWorkspace \
  -H 'content-type: application/json' -H 'x-csrf-token: orpc' -H "cookie: $WEND_COOKIE" \
  -d '{"json":{"apiKey":"dub_first"}}'

curl https://app.acme.com/api/rpc/imports/dub \
  -H 'content-type: application/json' -H 'x-csrf-token: orpc' -H "cookie: $WEND_COOKIE" \
  -d '{"json":{"workspaceId":"<id from the first response>","apiKey":"dub_first","dryRun":false}}'
```

Each import is one transaction, so a failure saves nothing. Running it again is safe: it adds only what is new and replaces click totals, so nothing doubles.

## After the import

Every imported domain is `pending` and serves nothing. Follow [`custom-domains.md`](custom-domains.md) to verify each one when you move its DNS. Set each root URL before you move DNS, because Dub's API returns it empty.

## What the report flags

- **Collisions**: Wend keeps slugs unique per domain and ignores case. When two Dub links differ only by case, the one with more clicks is imported. A slug that Wend already holds with another destination stays as it is, so your edits survive a rerun.
- **Invalid**: a link that fails the rules of the link endpoints is not imported.
- **Repaired**: Dub can store a destination such as `https:/acme.com`. Browsers accept it and the link endpoints do not, so the importer saves `https://acme.com/`.
- **Archived**: Dub keeps archived links redirecting. In Wend, an archived link acts as a missing slug and goes to the domain's 404 URL. Make a link active if it should keep working.
- **Features Wend lacks**: expiry, passwords, geo and device targeting, cloaking, custom previews, conversion tracking, A/B tests and folders. The link imports, and the feature does not.

Dub also forwards a visit's query string to the destination, and Wend does not. The report cannot flag this, because a link stores no record of it. Check any campaign that adds parameters to a short link.
