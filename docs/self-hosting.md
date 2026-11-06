# Self-hosting Wend

Wend runs as one Docker container plus Postgres. No Cloudflare, Stripe or Google account is needed. The image holds the API and the redirect server. It does not hold the dashboard yet, because the dashboard's UI library is not published. Until then the dashboard host answers 404 for every page, and the API and redirects work normally.

## Build the image

No registry hosts the image yet, so build it from this repo:

```sh
docker build -t wend .
```

## Run it

Save this as `compose.yaml` and replace the two secrets and the hostname:

```yaml
services:
  app:
    image: wend
    restart: unless-stopped
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      DATABASE_URL: postgresql://wend:change-me@postgres:5432/wend
      BETTER_AUTH_SECRET: generate-with-openssl-rand-base64-32
      BETTER_AUTH_URL: https://wend.example.com
    ports:
      - "6771:6771"

  postgres:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: wend
      POSTGRES_PASSWORD: change-me
      POSTGRES_DB: wend
    volumes:
      - postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U wend"]
      interval: 5s
      timeout: 5s
      retries: 10

volumes:
  postgres_data:
```

`docker compose up -d` starts both. The container reports healthy once `/api/health` answers.

## Settings

| Variable             | Required | Purpose                                                                                      |
| -------------------- | -------- | -------------------------------------------------------------------------------------------- |
| `DATABASE_URL`       | Yes      | The Postgres connection. Use a direct connection, because migrations need an advisory lock.  |
| `BETTER_AUTH_SECRET` | Yes      | Signs session cookies. Generate one with `openssl rand -base64 32`.                          |
| `BETTER_AUTH_URL`    | Yes      | The address of the dashboard and API. Every other hostname goes to the redirect handler.     |
| `TRUSTED_PROXIES`    | Behind a proxy | Comma-separated IPs or CIDR ranges of your reverse proxies. See the next section.      |
| `RUN_MIGRATIONS`     | No       | Set it to `false` to skip migrations on boot.                                                |
| `COUNTRY_DATABASE_PATH` | No | The country database file. The image sets it to its own copy. |
| `API_PORT`           | No       | The port inside the container. The default is 6771.                                          |

The image sets `NODE_ENV=production`. Keep that value, because sign-in rate limiting runs only under it.

## Behind a reverse proxy

**Set `TRUSTED_PROXIES` if anything sits in front of the container.** Without it, the app sees the proxy as the only client. Every visitor then shares one sign-in rate limit, so a few failed sign-ins lock everyone out for a short time. Every click also gets an empty country. The container prints a reminder at boot while the variable is unset.

Use the address the proxy connects from, as the container sees it. With a proxy in the same Compose project, that is the Docker network's range, such as `172.18.0.0/16`. `docker network inspect` shows the range. Trust only your own proxies, because a trusted proxy can claim any client address.

[`deploy/Caddyfile`](../deploy/Caddyfile) is a sample Caddy setup, with TLS for custom domains.

## Migrations and upgrades

The container applies pending migrations on every boot, before the server starts. To upgrade, rebuild the image and restart the container.

- A failed migration stops the boot and the container exits with an error. It never serves traffic on a half-migrated database. Read the logs, fix the cause, and follow Prisma's guide to [resolving failed migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing).
- Prisma takes a Postgres advisory lock, so two containers booting together cannot both migrate. One that waits longer than 10 seconds for the lock exits, and its restart policy starts it again.
- The first migration enables the `citext` extension, so the database user needs the `CREATE` privilege on the database.
- If the database is unreachable at boot, the container exits and its restart policy tries again.
- A stop request during a migration waits for that migration to finish, then exits.

To migrate separately, set `RUN_MIGRATIONS=false` and run `bun run db:deploy` from a checkout of the same version before you start the new image.

## Country data

The build downloads DB-IP's IP to Country Lite database to `/app/data/country.mmdb`. If the download fails, the build continues, and clicks have an empty country. DB-IP publishes a new file each month, so rebuild with `docker build --no-cache` to refresh it, or mount your own file and point `COUNTRY_DATABASE_PATH` at it.

[IP Geolocation by DB-IP](https://db-ip.com), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The file is unchanged apart from decompression. Keep this credit if you redistribute the image.

## Stopping

`docker stop` sends `SIGTERM` to the server. The server finishes its requests, closes connections that are still open after 5 seconds, and saves buffered clicks to Postgres. This takes less than the 10 seconds Docker waits by default, so keep that default or raise it. A forced kill loses up to one second of clicks.
