#!/bin/sh
# Deploys on the VPS, from the repository root: sh scripts/deploy.sh
# The new image checks its environment variables, then the release step (migrations +
# admin:create) runs, both before the running app is replaced: a failure in either
# leaves the current version serving.
# ENV_FILE overrides .env.production; DEPLOY_SKIP_PULL=1 skips git pull.
set -eu

ENV_FILE="${ENV_FILE:-.env.production}"
if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: $ENV_FILE not found: create it in the repository root (docs/guide.md, \"Deploy (Docker on a VPS)\")." >&2
  exit 1
fi
# Absolute: Compose resolves env_file against deploy/, not the current directory.
APP_ENV_FILE="$(cd "$(dirname "$ENV_FILE")" && pwd)/$(basename "$ENV_FILE")"
export APP_ENV_FILE

compose() {
  docker compose -f deploy/compose.yml --env-file "$ENV_FILE" "$@"
}

if [ "${DEPLOY_SKIP_PULL:-}" != 1 ]; then
  git pull --ff-only
fi

compose build

# --no-deps: without it Compose would run the release step first.
if ! compose run --rm --no-deps app node dist/check-env.js; then
  echo "ERROR: the environment check failed: nothing was migrated and the running version was left untouched. Fix $ENV_FILE (see the output above) and deploy again." >&2
  exit 1
fi

if ! compose run --rm release; then
  echo 'ERROR: the release step failed: the running version was left untouched. Fix the cause (see the output above) and deploy again.' >&2
  exit 1
fi

# depends_on runs the release step again before the new app starts; it is idempotent.
compose up -d
compose ps
