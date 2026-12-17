# Slype API

Use the origin that serves your dashboard. Each install serves its own OpenAPI document at `/api/v1/openapi.json`. See the [Slype Cloud API reference](https://app.slype.io/api/v1/openapi.json) for the routes, request fields and response formats.

## Create and edit a personal key

Open your account menu and choose **API keys**. Choose **New key**. Name the script, select the workspaces it needs and choose permissions for each one. You can select workspaces where you are an owner or admin. A new workspace starts with no access for existing keys.

Choose **All domains** or one of the workspace's own domains. Check each selection before saving. Copy the key before choosing **Done**. Slype saves a hash and a short prefix. You can’t display the full key again.

**Last used** shows the last successful request across all workspaces, updated at most once a minute. **Never** means a new key hasn’t been used. Older keys show **Unknown** until the first successful request after upgrading. That request also fills in the prefix.

Choose **API reference** to open your installation’s OpenAPI document.

Open the key’s actions menu. Choose **Edit** to change permissions or remove a workspace without changing the key. Choose **Revoke** to stop every script using the key in every workspace.

## Connect an MCP client

Use a Model Context Protocol (MCP) client that supports Streamable HTTP and custom headers. Create a personal key with read access to the workspaces you want to compare. For example, grant `domains:read`, `links:read` and `stats:read` to find links and check their traffic. Add `tags:read` to look up tags.

1. Add a remote server in your client. Choose Streamable HTTP.
2. Enter your dashboard address followed by `/mcp`. On Slype Cloud, use `https://app.slype.io/mcp`.
3. Store the key in your client’s secret settings. Set the `Authorization` header to `Bearer <your key>`.
4. Ask the agent to list the workspaces it can access.

`listWorkspaces` returns the workspace IDs, names, permissions and domain limits for the key. With one workspace, you can omit `workspaceId`. With several, pass the ID to each call. The dashboard’s active workspace has no effect.

For example, ask the agent to compare clicks on your launch links last week. It can use `listDomains` and `listTags` to find filters, search by slug or destination with `listLinks`, then call `getStats` for each link. Use the same dates for each workspace and label each result with its workspace name. Each workspace uses its own time zone.

`getStats` accepts a `report` of `workspace`, `domain` or `link`. Supply `domainId` for a domain and `linkId` for a link. If the key covers one domain in a workspace, use the domain report for that domain. Credit country data to [DB-IP](https://db-ip.com).

The server exposes only read tools, even when your key allows writes. Revoking the key stops access on the next request.

## Review a workspace

Open **Settings** under Workspace, then **Integrations**. Admins can see the owner, domain limit and permissions of each key that can access this workspace. Select the scope count to see the permissions. Choose **Remove access** from the key’s actions menu to end access here immediately. The same key still works in its other workspaces.

Keys from older installs keep their original permissions. If a key has no recorded owner, an admin can create a personal key, switch the script to it and remove the old key here.

Leaving a workspace ends a key's access to it. Deleting a domain ends access to that workspace for keys limited to the domain. Removing the last workspace revokes the key. When an admin becomes a member, their keys lose `domains:write` in that workspace. A later promotion does not restore the permission.

## Use one key in two workspaces

Set `SLYPE_URL` to the dashboard origin and load `SLYPE_API_KEY` from your secret manager. Send the key as a bearer token. The API ignores browser sessions.

`GET /api/v1/workspaces` returns the ID, name, effective scopes and domain limit of each workspace the key can access. A null `domainId` means all domains. Discovery gives no additional permissions. Switching workspaces in the dashboard has no effect on a script.

This Bash example uses curl and jq. It lists the first page of links in two workspaces that allow `links:read`. If the key covers more than two, select the intended IDs from the discovery response.

```bash
set -euo pipefail

slype_get() {
  curl --fail --silent --show-error \
    --header "Authorization: Bearer $SLYPE_API_KEY" \
    "$SLYPE_URL/api/v1/$1"
}

ids=$(slype_get workspaces | jq -er '
  [.[] | select(.scopes | index("links:read")) | .id]
  | if length == 2 then .[] else error("Expected two readable workspaces") end
')

for id in $ids
do
  slype_get "workspaces/$id/links" |
    jq --arg workspace "$id" '{workspace: $workspace, links: .items}'
done
```

## Retry a create request

When you create a link or tag, you can send an `Idempotency-Key` header. Generate a unique value of 1 to 255 characters for each new request. If you lose the reply, send the same request with the same header and API key within 24 hours.

Slype checks your current access and returns the original `201` response with `Idempotent-Replayed: true`, even if someone has edited the item. Within a workspace, reusing the value for a different request or a deleted item returns `409 Conflict`. Use a new value to create a replacement.

After 24 hours, Slype treats the request as new. Without the header, two requests can create two short links to the same destination.

## Permissions

Read and write permissions are independent. Every route below starts with `/api/v1/workspaces/{workspaceId}`.

| Scope | Access |
| --- | --- |
| `links:read` | List links and read a link by ID. |
| `links:write` | Create, edit and delete links. On a shared domain you cannot change the slug or delete the link. |
| `tags:read` | List workspace tags. Link counts respect the domain limit. |
| `tags:write` | Create tags. Changing or deleting a tag requires access to all domains. |
| `domains:read` | List workspace domains and verified shared domains with `GET /domains`. A limited key sees only its domain. |
| `domains:write` | Add, inspect, verify, change and delete workspace domains. Only admins and owners can grant or use this permission. A limited key can manage its domain but cannot add another. |
| `stats:read` | Read `/stats`, `/domains/{domainId}/stats` and `/links/{linkId}/stats`. A limited key's workspace totals include only its domain. |

To set up a domain, send its `hostname` to `POST /domains`. Read the verification TXT record and any routing CNAME from `GET /domains/{domainId}`. Publish the records, then call `POST /domains/{domainId}/verify`. Set `rootUrl` and `notFoundUrl` with `PATCH /domains/{domainId}`. Send null to clear a redirect. Deleting the domain also deletes its links and clicks. Send the exact hostname as `confirmHostname` in the JSON body of `DELETE /domains/{domainId}`.

Reports default to the last 30 days. Use `from` and `to` in `YYYY-MM-DD` format for up to 366 days. Both dates are inclusive in the workspace's time zone. Reports exclude bots. Imported clicks count toward lifetime totals only.
