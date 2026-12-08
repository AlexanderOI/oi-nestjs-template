#!/bin/sh
# Release step, run once per deploy before the new app starts (docker-compose.prod.yml).
# Migrates, then creates the first admin when ADMIN_EMAIL is set. Any failure exits non-zero,
# so the new app version does not start.
# Every step must be idempotent: scripts/deploy.sh runs it twice per deploy (run --rm, then up).
set -eu

bun run db:migrate

if [ -z "$(printf '%s' "${ADMIN_EMAIL:-}" | tr -d '[:space:]')" ]; then
  echo 'WARNING: ADMIN_EMAIL is not set: skipping admin:create. Set it in .env.production and deploy again to create the first admin.' >&2
  exit 0
fi

exec bun run admin:create
