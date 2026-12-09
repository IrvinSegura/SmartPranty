#!/bin/sh
# Brings the database up to date before the server starts. Both steps are idempotent.
# Set RUN_MIGRATIONS=0 to skip them (for example on extra replicas).
set -e

if [ "${RUN_MIGRATIONS:-1}" = "1" ]; then
  echo "Applying migrations..."
  alembic upgrade head
  echo "Loading seed data..."
  python -m app.seed.load
fi

exec "$@"
