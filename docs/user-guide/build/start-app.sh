#!/usr/bin/env sh
# Runs the guide's own copy of Kainow (API and worker) on the kainow_guide database, port 3471, with sign-in codes
# and emails written to .run/api.log and .run/worker.log instead of being sent. Stops both on Ctrl+C.
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$here/.run"
cd "$here/../../../app"
export DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/kainow_guide
export AUTH_SECRET=guide-demo-secret-0123456789abcdefghijkl LOG_SIGN_IN_CODES=true COOKIE_SECURE=false
export PORT=${KAINOW_GUIDE_PORT:-3471} APP_URL=http://localhost:${KAINOW_GUIDE_PORT:-3471}
export EMAIL_PROVIDER=log EMAIL_FROM="Kainow <no-reply@example.org>"
node dist/main.js > "$here/.run/api.log" 2>&1 &
api=$!
node dist/worker/main.js > "$here/.run/worker.log" 2>&1 &
worker=$!
trap 'kill $api $worker 2>/dev/null' INT TERM EXIT
wait $api
