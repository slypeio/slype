# Slype API

Use the origin that serves your dashboard. Each install serves its own OpenAPI document at `/api/v1/openapi.json`. See the [Slype Cloud API reference](https://app.slype.io/api/v1/openapi.json) for the routes, request fields and response formats.

## Create and edit a personal key

Open your account menu and choose **API keys**. Choose **New key**. Name the script, select the workspaces it needs and choose read or write access for each one. You can select workspaces where you are an owner or admin. A new workspace starts with no access for existing keys.

A key covers every domain in its workspaces. Check each selection before saving. Copy the key before choosing **Done**. Slype saves a hash and a short prefix. You can’t display the full key again.

**Last used** shows the last successful request across all workspaces, updated at most once a minute. **Never** means a new key hasn’t been used. Older keys show **Unknown** until the first successful request after upgrading. That request also fills in the prefix.

Choose **API reference** to open your installation’s OpenAPI document.

Open the key’s actions menu. Choose **Edit** to change access or remove a workspace without changing the key. Choose **Revoke** to stop every script using the key in every workspace.

## Connect an MCP client

Add a remote Model Context Protocol (MCP) server in your client. Choose Streamable HTTP and enter your dashboard address followed by `/mcp`. On Slype Cloud, use `https://app.slype.io/mcp`.

### Sign in with OAuth

1. Choose **Connect** in your client and sign in to Slype. Check the address Slype will return you to. The app supplies its own name.
2. Select the workspaces you want to share. You can share workspaces where you’re an owner or admin.
3. Review each workspace separately. Slype selects read access by default. An app always gets the whole workspace.
4. Choose **Allow access** to return to your client. Choose **Deny** to cancel.

Each refresh token lasts 90 days. A successful refresh starts a new 90-day period. If the response gets lost, retry the same request within 30 seconds to get the same tokens. Reusing the old token after that ends the connection. Other approvals for the same app stay active.

Leave write access off for reporting. With write access, the app can also create and edit links, tags and, for an admin, domains. Apps can’t delete anything or issue keys.

Open your account menu and choose **Connected apps**. Use **Remove workspace access** to remove one workspace or **Revoke connection** to remove all workspaces on that connection. Joining a workspace never adds it to an existing connection. To grant more access, connect again and approve a new selection. Revoke the old connection if you no longer need it.

### Use a personal API key

For a client that supports custom headers, [create a personal key](#create-and-edit-a-personal-key). Read access is enough to find links and check traffic. Save the key in your client’s secret settings and set the `Authorization` header to `Bearer <your key>`.

### Check access

Ask your agent to list the workspaces it can access. `listWorkspaces` returns the workspace IDs, names and access levels for the connection. With one workspace, you can omit `workspaceId`. With several, pass the ID to each call. The dashboard’s active workspace has no effect.

For example, ask the agent to compare clicks on your launch links last week. It can use `listDomains` and `listTags` to find filters, search by slug or destination with `listLinks`, then call `getStats` for each link. Use the same dates for each workspace and label each result with its workspace name. Each workspace uses its own time zone.

`getStats` accepts a `report` of `workspace`, `domain` or `link`. Supply `domainId` for a domain and `linkId` for a link. Credit country data to [DB-IP](https://db-ip.com).

The MCP server exposes only read tools. Revoking a key or app connection stops access on the next request.

## Review a workspace

Open **Settings** under Workspace, then **Integrations**. Admins can see each key and connected app with access to this workspace, with its owner and access level. Choose **Remove access** for a key or **Remove workspace access** for an app. Other workspaces keep their settings.

Keys from older installs keep their access. If a key has no recorded owner, an admin can create a personal key, switch the script to it and remove the old key here.

Leaving a workspace removes it from your keys and app connections. Removing the last workspace revokes the key or connection. A key can change domains only while its owner is an admin or owner.

## Use one key in two workspaces

Set `SLYPE_URL` to the dashboard origin and load `SLYPE_API_KEY` from your secret manager. Send the key as a bearer token. The API ignores browser sessions.

`GET /api/v1/workspaces` returns the ID, name and access level (`read` or `write`) of each workspace the key can access. A key covers every domain in its workspaces. Discovery gives no additional permissions. Switching workspaces in the dashboard has no effect on a script.

This Bash example uses curl and jq. It lists the first page of links in two workspaces. If the key covers more than two, select the intended IDs from the discovery response.

```bash
set -euo pipefail

slype_get() {
  curl --fail --silent --show-error \
    --header "Authorization: Bearer $SLYPE_API_KEY" \
    "$SLYPE_URL/api/v1/$1"
}

ids=$(slype_get workspaces | jq -er '
  [.[] | .id]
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

## Access levels

Each key or app has one level per workspace. Every route below starts with `/api/v1/workspaces/{workspaceId}`.

| Level | Access |
| --- | --- |
| `read` | List and read links, tags and domains, and read `/stats`, `/domains/{domainId}/stats` and `/links/{linkId}/stats`. |
| `write` | Also create, edit and delete links and tags. On a shared domain you cannot change the slug or delete the link. Admins and owners can also add, verify, change and delete domains. |

To set up a domain, send its `hostname` to `POST /domains`. Read the verification TXT record and any routing CNAME from `GET /domains/{domainId}`. Publish the records, then call `POST /domains/{domainId}/verify`. Set `rootUrl` and `notFoundUrl` with `PATCH /domains/{domainId}`. Send null to clear a redirect. Deleting the domain also deletes its links and clicks. Send the exact hostname as `confirmHostname` in the JSON body of `DELETE /domains/{domainId}`.

Reports default to the last 30 days. Use `from` and `to` in `YYYY-MM-DD` format for up to 366 days. Both dates are inclusive in the workspace's time zone. Reports exclude bots. Imported clicks count toward lifetime totals only.
