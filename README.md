# Slype

Slype is an open source link shortener. Self-hosting is the first-class option: one Docker container plus Postgres, with no Cloudflare, Stripe or Google account needed.

[Website](https://slype.io) · [Self-hosting](docs/self-hosting.md) · [Releases](https://github.com/slypeio/slype/releases)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-dark.webp">
  <img alt="The Slype dashboard, showing 30 days of clicks for a workspace and its top links" src="docs/images/dashboard-light.webp">
</picture>

## Features

- **Custom domains**: connect many domains to one workspace, each with its own root and 404 URLs. A domain proves ownership with a TXT record, and Caddy issues its certificate on the first request.
- **Links**: short links with tags, notes, search and filters. Redirects use 302, so a changed destination takes effect at once. An archived link stops redirecting, and a blocked one returns 410.
- **Click stats**: every link counts clicks by country, device, browser and referrer, with bots left out. Slype never stores a raw IP address. It looks up the country, then drops the IP.
- **Workspaces and teams**: owners, admins and members, with invite links that need no email provider.
- **[MCP server](docs/api.md#connect-an-mcp-client)** lets agents find links and compare click stats across selected workspaces with OAuth or a personal API key.
- **[REST API](docs/api.md)**: manage links, tags and domains and read click stats. Give one API key different permissions in each workspace.
- **Import from Dub**: bring your links and their lifetime click totals.

## Quickstart

Save this as `compose.yaml`:

```yaml
services:
  slype:
    image: ghcr.io/slypeio/slype:latest
    restart: unless-stopped
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      DATABASE_URL: postgresql://slype:change-me@postgres:5432/slype
      BETTER_AUTH_SECRET: replace-with-openssl-rand-base64-32
      BETTER_AUTH_URL: http://localhost:6771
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

Then start it:

```sh
docker compose up -d
```

The container applies its database migrations, then serves the dashboard at http://localhost:6771. Sign up there to create the first account.

`latest` is the newest release, built for `amd64` and `arm64`. Each release also has its own tag, such as `ghcr.io/slypeio/slype:0.1.0`. [Self-hosting](docs/self-hosting.md#get-the-image) lists the tags.

This setup is for trying Slype on your own machine. For a server, [`deploy/`](deploy) holds a Compose file with Caddy, which gets TLS certificates for the dashboard and every custom domain. [Self-hosting](docs/self-hosting.md) walks through it and covers every setting, upgrades and the country data.

## Docs

- [Self-hosting](docs/self-hosting.md)
- [Custom domains](docs/custom-domains.md)
- [Importing from Dub](docs/importing-from-dub.md)
- [Cloud edge](docs/cloud-edge.md), the Cloudflare Worker that Slype Cloud uses for redirects

## Slype Cloud

Slype Cloud will run this same code for you, with short links on `slype.link` or your own domains. It isn't open yet: join the waitlist at [slype.io](https://slype.io). It sells hosting only. Every feature lives in this repo under the same license, and no feature is held back for the cloud. Plan limits apply to cloud workspaces and never to a self-hosted install.

The cloud serves redirects from a Cloudflare Worker, which lives in `apps/edge`. A self-hosted install doesn't need it.

## Contributing

Bug reports, ideas and pull requests are welcome. Open a [GitHub issue](https://github.com/slypeio/slype/issues) for a bug or a feature request. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to run the repo and what to check before a pull request.

To report a security problem, don't open an issue. Follow [SECURITY.md](SECURITY.md) instead.

## The name

A slype is a covered passage in a cathedral or abbey, often between the transept and the chapter house. Monks used it as a shortcut, which is what a short link is: a quick way through to where you're going.

The project was called Wend until November 2026.

## License

Slype is licensed under the [GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service, you must offer its source to the people who use it.
