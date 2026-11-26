# Custom domains

A custom domain needs two DNS records and a TLS server. Slype works with Caddy, which gets a certificate for each verified domain on its first request. Cloudflare is not involved.

## Set up Caddy

Copy [`deploy/Caddyfile`](../deploy/Caddyfile) and set the variables listed at its top. Ports 80 and 443 must reach Caddy, because the certificate authority connects to them.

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

The other workspace loses that domain, with its links, its clicks and the API keys limited to it.

A domain that was verified once cannot be taken over, even after it loses its DNS record and returns to `pending`. Slype refuses, because the domain holds a real owner's links and clicks. The workspace that holds it must delete it first.

## Delete a domain

Deleting a domain deletes its links, its clicks and the API keys limited to it. The API needs the hostname as a confirmation, and `domains.get` returns the link count so a dashboard can show what will go.
