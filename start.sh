#!/bin/sh
# Container entrypoint. Set RUN_DB_PUSH=1 once to create the database tables
# on startup (for hosts with no shell), then remove it.
if [ "$RUN_DB_PUSH" = "1" ]; then
  echo "RUN_DB_PUSH=1: creating database tables"
  timeout 180 pnpm --filter @workspace/db run push \
    && echo "Database tables are ready" \
    || echo "Database push failed or timed out; starting the server anyway"
fi
exec node --enable-source-maps artifacts/api-server/dist/index.mjs
