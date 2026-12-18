# Self-hosting Slype

Slype runs as one Docker container plus Postgres. No Cloudflare, Stripe or Google account is needed. The image holds the dashboard, the API and the redirect server.

## Get the image

Each release publishes the image to GitHub's container registry, tagged with its version, for `linux/amd64` and `linux/arm64`:

```sh
docker pull ghcr.io/slypeio/slype:0.1.0
```

| Tag | What it points at | Platforms |
| --- | --- | --- |
| `0.1.0` | That release, never moved | amd64, arm64 |
| `0.1` | The newest `0.1.x` release, which only adds fixes | amd64, arm64 |
| `latest` | The newest release | amd64, arm64 |
| `main` | The newest commit on `main` | amd64 |
| `<sha>` | One commit on `main`, such as `ghcr.io/slypeio/slype:<sha>` | amd64 |

Pin a version on a server, so you choose when to upgrade. The [releases page](https://github.com/slypeio/slype/releases) lists each version with its changes. `latest` moves with each release. `main` moves on every push to `main`, and when several pushes land close together, CI may publish only the newest one.

To build it yourself instead, run this from the root of the repo:

```sh
docker build --file apps/api/Dockerfile -t ghcr.io/slypeio/slype:latest .
```

## Run it with Caddy

[`deploy/`](../deploy) holds a ready setup: the app, Postgres, and Caddy, which gets a certificate for the dashboard and for each verified custom domain. You need a server with Docker, ports 80 and 443 open, and a DNS record that points the dashboard's hostname at the server.

```sh
mkdir slype && cd slype
curl -fsSLO https://raw.githubusercontent.com/slypeio/slype/main/deploy/compose.yaml
curl -fsSLO https://raw.githubusercontent.com/slypeio/slype/main/deploy/Caddyfile
curl -fsSL -o .env https://raw.githubusercontent.com/slypeio/slype/main/deploy/.env.example
```

Fill in every value in `.env`, then start it:

```sh
docker compose up -d
```

Open `https://` plus the hostname you set in `SLYPE_DASHBOARD_HOST`, and sign up to create the first account. The Compose file already sets `TRUSTED_PROXIES` for Caddy. To add more settings from the table below, add them under `environment` in `compose.yaml`.

## Run it behind your own proxy

If a reverse proxy already runs on the server, run only the app and Postgres. The container serves plain HTTP, and the sample below publishes it on loopback only. [`deploy/Caddyfile`](../deploy/Caddyfile) shows what the proxy must do, including TLS for custom domains.

Save this as `compose.yaml`. Replace the Postgres password in both places, the secret and the hostname:

```yaml
services:
  app:
    image: ghcr.io/slypeio/slype:latest
    restart: unless-stopped
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      DATABASE_URL: postgresql://slype:change-me@postgres:5432/slype
      BETTER_AUTH_SECRET: generate-with-openssl-rand-base64-32
      BETTER_AUTH_URL: https://slype.example.com
      # TRUSTED_PROXIES: 172.18.0.0/16
    # Room for a migration to finish. See "Migrations and upgrades".
    stop_grace_period: 5m
    ports:
      - "127.0.0.1:6771:6771"

  postgres:
    image: postgres:18-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: slype
      POSTGRES_PASSWORD: change-me
      POSTGRES_DB: slype
    volumes:
      - postgres_data:/var/lib/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U slype"]
      interval: 5s
      timeout: 5s
      retries: 10

volumes:
  postgres_data:
```

`docker compose up -d` starts both. The container reports healthy once `/api/health` answers. To check the app the way your proxy reaches it, send the hostname from `BETTER_AUTH_URL`:

```sh
curl -H 'Host: slype.example.com' http://127.0.0.1:6771/api/health
```

This prints `{"status":"ok"}`, plus the image's commit as `revision` on a published image. The same hostname serves the dashboard: open `BETTER_AUTH_URL` in a browser to reach the sign-in page, and sign up to create the first account. The app answers only that hostname and loopback hosts. Any other hostname goes to the redirect handler, so a request to the server's own name finds no link.

## Settings

| Variable             | Required | Purpose                                                                                      |
| -------------------- | -------- | -------------------------------------------------------------------------------------------- |
| `DATABASE_URL`       | Yes      | The Postgres connection. Use a direct connection, because migrations need an advisory lock.  |
| `BETTER_AUTH_SECRET` | Yes      | Signs session cookies. Generate one with `openssl rand -base64 32`.                          |
| `BETTER_AUTH_URL`    | Yes      | The address of the dashboard and API. Every other hostname goes to the redirect handler.     |
| `DASHBOARD_PATH`     | No       | The built dashboard's folder. The image sets it to its own copy.                             |
| `TRUSTED_PROXIES`    | Behind a proxy | Comma-separated IPs or CIDR ranges of your reverse proxies, plus `cloudflare` behind Cloudflare. See the next section. |
| `SIGN_UP`            | No       | `open` (the default) lets anyone create an account. `invite` needs an invite link, except for the first user, so create your account before you make the instance public. |
| `RUN_MIGRATIONS`     | No       | Set it to `false` to skip migrations on boot.                                                |
| `COUNTRY_DATABASE_PATH` | No | The country database file. The image sets it to its own copy. |
| `API_PORT`           | No       | The port inside the container. The default is 6771.                                          |
| `CLOUDFLARE_SAAS_*`  | No       | Cloud instance only. Leave them unset to keep Caddy. See [custom domains](custom-domains.md). |
| `HIGHSEAT_SITE`      | No       | A Highseat site id, for analytics of the dashboard. Off unless it and `HIGHSEAT_SECRET` are set. |
| `HIGHSEAT_SECRET`    | No       | The site secret for `HIGHSEAT_SITE`, from the site's Installation settings in Highseat.      |
| `SLYPE_UPDATE_CHECK` | No       | `off` stops the weekly update check. See [Update check](#update-check).                      |
| `DO_NOT_TRACK`       | No       | `1` or `true` also stops the update check.                                                   |

The image sets `NODE_ENV=production`. Keep that value, because sign-in rate limiting runs only under it.

## Update check

Once a week, a release image asks slype.io whether a newer release exists. When one does, the dashboard shows "Update to" and the version at the bottom of the sidebar, linked to its release notes. The same request tells the Slype maintainers roughly how many installs exist and which versions they run.

- **What it sends:** a `POST` to `https://slype.io/api/update-check` with a JSON body of two fields: `installId`, a random UUID created on the first check and stored in the `Instance` table, and `version`, the running release, such as `0.2.0`. Nothing else goes in the body: no hostname, no counts of users or links, no settings.
- **What slype.io keeps:** the install id, the version it last reported, and the days it was first and last seen. It stores no IP address and no request header.
- **How often:** at boot, then once a day the server checks whether a week has passed since slype.io last answered. A failed check logs one warning, retries the next day and never stops the server.
- **When it runs:** only in an image built from a release tag, which knows its version. Images tagged `main` or a commit SHA, a development server, and Slype Cloud, which runs `main` builds, send nothing.
- **Turning it off:** set `SLYPE_UPDATE_CHECK=off` or `DO_NOT_TRACK=1`. The server then sends no request and the dashboard shows no update link.

## Analytics

Apart from the update check, Slype sends nothing to anyone by default. Slype Cloud uses [Highseat](https://highseat.com) to count dashboard page views and actions such as signups and new links. A self-hosted install does the same only when you set both `HIGHSEAT_SITE` and `HIGHSEAT_SECRET` to a Highseat site of your own.

With both set, the dashboard loads Highseat's tracker, which it reads from the server at runtime, so the image holds no site id. The server sends its events with the site secret. Events carry a user id and workspace, domain and link ids, never an email, a name, a hostname or a destination. Short-link visitors are never tracked, and a redirect does no analytics work.

## Behind a reverse proxy

**Set `TRUSTED_PROXIES` if anything sits in front of the container.** Without it, the app sees the proxy as the only client. Every visitor then shares one sign-in rate limit, so a few failed sign-ins lock everyone out for a short time. Every click also gets an empty country. The container prints a reminder at boot while the variable is unset.

Use the address the proxy connects from, as the container sees it. With a proxy in the same Compose project, or on the host through the published port, that is in the Docker network's range, such as `172.18.0.0/16`. `docker network inspect` shows the range. Trust only your own proxies, because a trusted proxy can claim any client address.

### Behind Cloudflare

Add the `cloudflare` entry when the site sits behind proxied Cloudflare records. Cloudflare connects from its own addresses and names the visitor in `cf-connecting-ip`. The app reads that header only when the hop that reached your proxy is in [Cloudflare's published ranges](https://www.cloudflare.com/ips/), so a client that connects to your server directly cannot set its own address.

- **Cloudflare connects to the app:** `TRUSTED_PROXIES=cloudflare`.
- **Cloudflare connects to your proxy:** list the proxy too, as in `TRUSTED_PROXIES=cloudflare,172.18.0.0/16`. The proxy must pass the Cloudflare address in `x-forwarded-for`, which Traefik and Caddy do by default.

## Migrations and upgrades

The container applies pending migrations on every boot, before the server starts. To upgrade, pull the new image and recreate the container: `docker compose pull && docker compose up -d`.

- A failed migration stops the boot and the container exits with an error. It never serves traffic on a half-migrated database. Every later boot then exits with `P3009` until you resolve it, as the next section shows.
- Prisma takes a Postgres advisory lock, so two containers booting together cannot both migrate. One that waits longer than 10 seconds for the lock exits, and its restart policy starts it again.
- The first migration enables the `citext` extension, so the database user needs the `CREATE` privilege on the database.
- Background jobs, such as the domain checks, run on [pg-boss](https://github.com/timgit/pg-boss) in the same database. At start, the server creates a `pgboss` schema for it and keeps it up to date, which needs the same `CREATE` privilege. Nothing else needs setting up. Finished jobs are deleted after an hour. Run one container per database.
- If the database is unreachable at boot, the container exits and its restart policy tries again.
- A stop request during a migration lets that migration finish, then exits, as long as the stop timeout allows it. Docker sends SIGKILL when the timeout ends, which is 10 seconds by default. A killed migration counts as failed, so the sample sets `stop_grace_period: 5m`. With `docker run`, pass `--stop-timeout 300`. Use a longer time if a migration can run longer.

The sample Compose files run Postgres 18. A new Postgres major version cannot read the old one's data, so changing the image tag alone leaves Postgres unable to start. Move the data with `pg_dump` and a restore, or with `pg_upgrade`, as the [Postgres upgrade guide](https://www.postgresql.org/docs/current/upgrading.html) describes.

To migrate separately, set `RUN_MIGRATIONS=false` and run `bun run db:deploy` from a checkout of the same version before you start the new image.

### Recover from a failed migration

A container that keeps restarting cannot take `docker exec`, so run the command in a new container from the same image. The logs name the failed migration. Fix the cause first, and check whether the migration changed anything. Postgres undoes a migration that ran in one transaction. Undo any change that remains by hand, then mark the migration as rolled back:

```sh
docker run --rm -e DATABASE_URL=... --entrypoint sh ghcr.io/slypeio/slype:latest -c 'cd packages/database && bun run prisma migrate resolve --rolled-back <name>'
```

The next boot applies it again. If the migration did complete, use `--applied` in place of `--rolled-back`, and the next boot skips it.

With the sample Compose file, this form supplies `DATABASE_URL` and the network that reaches Postgres:

```sh
docker compose run --rm --no-deps --entrypoint sh app -c 'cd packages/database && bun run prisma migrate resolve --rolled-back <name>'
```

Replace `migrate resolve ...` with `migrate status` to list what the database has applied.

## Country data

The build downloads DB-IP's IP to Country Lite database to `/app/data/country.mmdb`. If the download fails, the build prints `Skipped the country database`, continues, and clicks have an empty country. Docker caches that result, so rebuild with `docker build --no-cache` to try again. Each published build downloads a fresh file, unless the download fails, in which case that image has no country data. DB-IP publishes a new file each month, so pull a newer image or rebuild with `docker build --no-cache` to refresh it, or mount your own file and point `COUNTRY_DATABASE_PATH` at it.

[IP Geolocation by DB-IP](https://db-ip.com), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The file is unchanged apart from decompression. Keep this credit if you redistribute the image.

## Outbound requests

To show site icons in the dashboard, the server asks Google's favicon service (`www.google.com/s2/favicons`) for the icon of each destination's and referrer's hostname. A subdomain without an icon uses its main domain's icon. Google sees the hostname only, never the full link, and your visitors' and teammates' browsers never contact Google. The server gives up after 6 seconds and keeps the answers in memory for a day. A blocked request only leaves a letter in place of the icon.

## Stopping

`docker stop` sends `SIGTERM` to the server. The server finishes its requests, closes connections that are still open after 5 seconds, and saves buffered clicks to Postgres. A background job still running after 4 seconds is stopped and runs again at its next scheduled time. That fits in Docker's default timeout of 10 seconds, so a running server never needs more. A migration at boot does, so keep the longer timeout from "Migrations and upgrades". The timeout is only an upper limit, and a running server still stops in about 5 seconds. A forced kill loses up to one second of clicks.
