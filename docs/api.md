# Slype API

Use the origin that serves your dashboard. Each install serves its own OpenAPI document at `/api/v1/openapi.json`. See the [Slype Cloud API reference](https://app.slype.io/api/v1/openapi.json) for the routes, request fields and response formats.

## Create and edit a personal key

Open your account menu and choose **API keys**. Choose **New key**. Name the script, select the workspaces it needs and choose permissions for each one. You can select workspaces where you are an owner or admin. A new workspace starts with no access for existing keys.

Choose **All domains** or one of the workspace's own domains. Check each selection before saving. Copy the key before choosing **Done**. Slype saves a hash and a short prefix. You can’t display the full key again.

**Last used** shows the last successful request across all workspaces, updated at most once a minute. **Never** means a new key hasn’t been used. Older keys show **Unknown** until the first successful request after upgrading. That request also fills in the prefix.

Choose **API reference** to open your installation’s OpenAPI document.

Open the key’s actions menu. Choose **Edit** to change permissions or remove a workspace without changing the key. Choose **Revoke** to stop every script using the key in every workspace.

## Connect an MCP client

Add a remote Model Context Protocol (MCP) server in your client. Choose Streamable HTTP and enter your dashboard address followed by `/mcp`. On Slype Cloud, use `https://app.slype.io/mcp`.

### Sign in with OAuth

1. Choose **Connect** in your client and sign in to Slype. Check the address Slype will return you to. The app supplies its own name.
2. Select the workspaces you want to share. You can share workspaces where you’re an owner or admin.
3. Review each workspace separately. Slype selects read access to links, tags, domains and click stats by default. Choose a domain to limit links and traffic reports. Tags belong to the whole workspace.
4. Choose **Allow access** to return to your client. Choose **Deny** to cancel.

Each refresh token lasts 90 days. A successful refresh starts a new 90-day period. If the response gets lost, retry the same request within 30 seconds to get the same tokens. Reusing the old token after that ends the connection. Other approvals for the same app stay active.

Leave the write permissions off for reporting. If you enable them, the app can also use the public API to create and edit links or tags. An app limited to one domain can create tags but can’t rename them. Apps can’t delete links or tags, manage domains or issue keys.

Open your account menu and choose **Connected apps**. Use **Remove workspace access** to remove one workspace or **Revoke connection** to remove all workspaces on that connection. Joining a workspace never adds it to an existing connection. To grant more access, connect again and approve a new selection. Revoke the old connection if you no longer need it.

### Use a personal API key

For a client that supports custom headers, [create a personal key](#create-and-edit-a-personal-key). Grant `domains:read`, `links:read` and `stats:read` to find links and check traffic. Add `tags:read` to look up tags. Save the key in your client’s secret settings and set the `Authorization` header to `Bearer <your key>`.

### Check access

Ask your agent to list the workspaces it can access. `listWorkspaces` returns the workspace IDs, names, permissions and domain limits for the connection. With one workspace, you can omit `workspaceId`. With several, pass the ID to each call. The dashboard’s active workspace has no effect.

For example, ask the agent to compare clicks on your launch links last week. It can use `listDomains` and `listTags` to find filters, search by slug or destination with `listLinks`, then call `getStats` for each link. Use the same dates for each workspace and label each result with its workspace name. Each workspace uses its own time zone.

`getStats` accepts a `report` of `workspace`, `domain` or `link`. Supply `domainId` for a domain and `linkId` for a link. If the connection covers one domain in a workspace, use the domain report for that domain. Credit country data to [DB-IP](https://db-ip.com).

The MCP server exposes only read tools. Revoking a key or app connection stops access on the next request.

## Review a workspace

Open **Settings** under Workspace, then **Integrations**. Admins can see the owner, domain limit and permissions of each key and connected app with access to this workspace. Choose **Remove access** for a key or **Remove workspace access** for an app. Other workspaces keep their settings.

Keys from older installs keep their original permissions. If a key has no recorded owner, an admin can create a personal key, switch the script to it and remove the old key here.

Leaving a workspace removes it from your keys and app connections. Deleting a domain removes that workspace from keys and apps limited to the domain. Removing the last workspace revokes the key or connection. When an admin becomes a member, their keys lose `domains:write` in that workspace. A later promotion does not restore the permission.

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
