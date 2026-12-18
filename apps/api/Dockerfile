# syntax=docker/dockerfile:1

# The image holds the bundled server, the built dashboard it serves, and the Prisma CLI that runs
# migrations on boot. Build it from the repository root with
# `docker build --file apps/api/Dockerfile .`. See docs/self-hosting.md for how to run it.

ARG BUN_IMAGE=oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b

FROM ${BUN_IMAGE} AS manifests
WORKDIR /app
# `bun install --frozen-lockfile` needs the manifest of every workspace in the lockfile.
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/edge/package.json apps/edge/
COPY apps/web/package.json apps/web/
COPY apps/www/package.json apps/www/
COPY packages/core/package.json packages/core/
COPY packages/database/package.json packages/database/prisma.config.ts packages/database/
COPY packages/database/prisma packages/database/prisma
COPY packages/redirect/package.json packages/redirect/
COPY packages/tsconfig/package.json packages/tsconfig/

FROM manifests AS server
RUN bun install --frozen-lockfile --production
COPY apps/api/scripts apps/api/scripts
COPY apps/api/src apps/api/src
COPY packages/core/src packages/core/src
COPY packages/database/src packages/database/src
COPY packages/redirect/src packages/redirect/src
RUN bun build apps/api/src/index.ts --target=bun --outfile=dist/server.js

# DB-IP's country database. Its CC BY 4.0 license requires this credit wherever the file travels.
# A failed download leaves the country of each click empty, so it does not stop the build.
ENV COUNTRY_DATABASE_PATH=/app/data/country.mmdb
RUN mkdir data \
  && echo "IP Geolocation by DB-IP (https://db-ip.com), licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)." > data/NOTICE \
  && (bun apps/api/scripts/update-country-database.ts || echo "Skipped the country database: the download failed. Rebuild with --no-cache to try again.")

# The dashboard is static files, so the final image needs none of the packages that build it. The
# lifecycle scripts stay off, because Vite needs none of them and the Git hook installer fails here.
FROM manifests AS dashboard
RUN bun install --frozen-lockfile --filter web --ignore-scripts
COPY packages/core/src packages/core/src
COPY packages/tsconfig packages/tsconfig
COPY apps/web/index.html apps/web/tsconfig.json apps/web/vite.config.ts apps/web/
COPY apps/web/public apps/web/public
COPY apps/web/src apps/web/src
RUN bun run --cwd apps/web build

# The server is one bundled file, so the final image needs only what the Prisma CLI needs. The
# files removed here are the largest ones the migrate commands never load. The CI image test runs
# `migrate deploy`, `status` and `resolve`, so a Prisma upgrade that needs one of them fails there.
FROM manifests AS migrations
RUN bun install --frozen-lockfile --production --filter @slype/database \
  && rm -rf node_modules/.bun/@electric-sql+pglite@* \
    node_modules/.bun/@prisma+adapter-pg@* \
    node_modules/.bun/@prisma+client@* \
    node_modules/.bun/@typescript+* \
    node_modules/.bun/prisma@*/node_modules/prisma/build/query_compiler_* \
    node_modules/.bun/typescript@*

FROM ${BUN_IMAGE}
LABEL org.opencontainers.image.source="https://github.com/slypeio/slype" \
      org.opencontainers.image.description="Slype, an open source link shortener" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
# `better-auth` rate limits only under `NODE_ENV=production`. `CHECKPOINT_DISABLE` stops the Prisma
# CLI from calling Prisma's update check on every boot.
ENV NODE_ENV=production \
    API_PORT=6771 \
    CHECKPOINT_DISABLE=1 \
    COUNTRY_DATABASE_PATH=/app/data/country.mmdb \
    DASHBOARD_PATH=/app/dashboard
WORKDIR /app
COPY --from=migrations /app/package.json ./
COPY --from=migrations /app/node_modules node_modules
COPY --from=migrations /app/packages/database/node_modules packages/database/node_modules
COPY --from=migrations /app/packages/database/package.json /app/packages/database/prisma.config.ts packages/database/
COPY --from=migrations /app/packages/database/prisma packages/database/prisma
COPY --from=server /app/dist/server.js ./
COPY --from=server /app/data data
COPY --from=dashboard /app/apps/web/dist dashboard
COPY --chmod=755 apps/api/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# Last, so a new commit rebuilds no earlier layer. CI passes the commit, and `/api/health` reports it.
# A release also passes its version, which turns on the weekly update check.
ARG REVISION=""
ARG VERSION=""
ENV REVISION=${REVISION} \
    VERSION=${VERSION}
USER bun
EXPOSE 6771
# A loopback host always reaches the app, whatever `BETTER_AUTH_URL` says.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${API_PORT}/api/health" || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
