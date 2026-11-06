#!/bin/sh
set -eu

# Killing a migration halfway leaves it marked as failed, and every later boot refuses to start.
# `docker stop` signals only this shell, so a migration can finish before the container exits. That
# holds only until Docker's stop timeout sends SIGKILL, so installs need a timeout longer than their
# slowest migration. docs/self-hosting.md sets one.
trap 'exit 143' INT TERM

if [ "${RUN_MIGRATIONS:-true}" != "false" ]; then
  bun run --cwd packages/database db:deploy
fi

if [ -z "${TRUSTED_PROXIES:-}" ]; then
  echo "TRUSTED_PROXIES is not set. Behind a reverse proxy, set it to the proxy's address, or every client shares one sign-in rate limit."
fi

# `exec` makes Bun PID 1, so `docker stop` reaches its SIGTERM handler and buffered clicks are saved.
exec bun server.js
