# Custom domains

A custom domain needs two DNS records and a TLS server. Slype works with Caddy, which gets a certificate for each verified domain on its first request. Cloudflare is not involved. The cloud instance uses Cloudflare for SaaS instead, as the last section describes.

## Set up Caddy

The Compose file in [`deploy/`](../deploy) runs Caddy with this setup already, as [self-hosting](self-hosting.md#run-it-with-caddy) describes. To run Caddy yourself, copy [`deploy/Caddyfile`](../deploy/Caddyfile) and set the variables listed at its top. Ports 80 and 443 must reach Caddy, because the certificate authority connects to them.

`TRUSTED_PROXIES` in the app must name Caddy's address. Without it, the app sees Caddy as the client for every request, so all clients share one sign-in rate limit and country stats stay empty.

Before Caddy issues a certificate, it calls `/.well-known/slype/tls-check?domain=<hostname>` on the app. The app answers 200 for a verified domain. Every other answer refuses, so Caddy never requests a certificate for an unknown or pending hostname.

## Add a domain

1. Add the hostname in the workspace. The domain starts as `pending` and serves nothing.
2. Publish the TXT record that Slype shows you. It looks like this:

   ```
   _slype-challenge.go.acme.com  TXT  "slype-verify=0123456789abcdef0123456789abcdef"
   ```

3. Ask Slype to verify the domain, or wait for the background check. The domain is now `verified`.
4. Point the hostname at your server with an `A`, `AAAA` or `CNAME` record.

The order lets you move a live domain without downtime: Slype accepts the domain before any traffic reaches it. Caddy gets the certificate when the first request arrives.

## Keep the TXT record

Leave the TXT record in place. A background check looks at each domain hourly. If two checks in a row find no record, the domain returns to `pending`, its redirects stop, and Caddy gets no new certificate for it. Publishing the record again verifies the domain at the next check, with its links intact.

## When another workspace holds your hostname

A workspace can add any hostname, and holds it as `pending` until it proves ownership. When you add a hostname that another workspace holds as `pending` and has never verified, Slype answers with a TXT record for your workspace. Publish that record and add the hostname again. The hostname moves to your workspace and is verified at once.

The other workspace loses the domain, its links and its clicks. Keys limited to that domain lose access to the other workspace.

A domain that was verified once cannot be taken over, even after it loses its DNS record and returns to `pending`. Slype refuses, because the domain holds a real owner's links and clicks. The workspace that holds it must delete it first.

## Delete a domain

Deleting a domain deletes its links and clicks. Keys limited to that domain lose access to this workspace. Access to other workspaces stays the same. The [API](api.md) requires the hostname to confirm deletion. The domain setup response includes the link count.

## The cloud instance: Cloudflare for SaaS

Self-hosted installs skip this section. With `CLOUDFLARE_SAAS_API_TOKEN`, `CLOUDFLARE_SAAS_ZONE_ID` and `CLOUDFLARE_SAAS_CNAME_TARGET` set, Slype adds each verified domain to a Cloudflare zone as a custom hostname, and removes it when the domain returns to `pending` or is deleted. The dashboard then shows a CNAME record to the target in place of the A or AAAA advice, with the status Cloudflare reports. A domain shows `Active` once Cloudflare reports both the hostname and its certificate as active. Without all three variables, Slype uses Caddy.

The zone needs this setup once, from its [getting started guide](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/getting-started/) and [Workers as your fallback origin](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/advanced-settings/worker-as-origin/):

1. Enable Cloudflare for SaaS on the zone.
2. Create a proxied record with no origin, such as `fallback.slype.link AAAA 100::`, and set it as the fallback origin for custom hostnames.
3. Create the CNAME target as a proxied CNAME to the fallback origin, such as `cname.slype.link CNAME fallback.slype.link`. This name goes in `CLOUDFLARE_SAAS_CNAME_TARGET`.
4. Add the Worker route `*/*` for the `apps/edge` Worker, so custom hostname traffic reaches it. A more specific route on the zone takes precedence over `*/*` for the hostnames it matches.
5. Create an API token with the zone's **SSL and Certificates: Edit** permission, limited to this zone, for `CLOUDFLARE_SAAS_API_TOKEN`. The zone's ID goes in `CLOUDFLARE_SAAS_ZONE_ID`.

Slype treats the zone's custom hostnames as its own. An hourly job deletes any custom hostname that no verified domain claims, which cleans up after a removal Cloudflare refused, so keep other custom hostnames off this zone. The job deletes a hostname only after two runs in a row found it unclaimed. A run that finds more than 10 such hostnames, or more than half of the zone, deletes nothing and logs a warning, so a server pointed at an empty or wrong database cannot wipe the zone.

Cloudflare validates each hostname and its certificate over HTTP once the CNAME is live. The Worker must pass `/.well-known/acme-challenge/*` and `/.well-known/pki-validation/*` through unchanged, or certificates never issue.

A hostname whose zone is in the same Cloudflare account as the SaaS zone does not route through the SaaS zone, because Cloudflare applies two zones in a row (O2O) only across [different accounts](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/saas-customers/how-it-works/#prerequisites). Give that zone its own Worker route to the `apps/edge` Worker, such as `go.example.com/*`, and keep its record proxied.
