#!/usr/bin/env sh
# Makes the kainow_guide database afresh: creates it if missing, empties it, migrates it and sends the setup invitation for
# Ada Admin. Stop the guide's API and worker first. Never point this at any other database.
set -e
here=$(cd "$(dirname "$0")" && pwd)
container=${KAINOW_TESTDB_CONTAINER:-kainow-testdb}
docker exec "$container" psql -U postgres -q -c "create database kainow_guide" 2>/dev/null || true
docker exec "$container" psql -U postgres -d kainow_guide -q -c "drop schema public cascade; create schema public"
cd "$here/../../../app"
export DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/kainow_guide
export AUTH_SECRET=guide-demo-secret-0123456789abcdefghijkl LOG_SIGN_IN_CODES=true
npm run -s migrate > /dev/null
npm run -s setup-invite -- ada.admin@example.org "Ada Admin"
