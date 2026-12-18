# One image runs the API, the worker and the one-off commands (migrate, create the first administrator).
# Build context is the app/ folder. Versions are pinned: change them deliberately, not by accident.

# --- the review screen ---
FROM node:26.15.0-bookworm-slim AS web
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# --- the API and worker, compiled ---
FROM node:26.15.0-bookworm-slim AS api
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
# The compile is the largest use of memory in an install or update (docs/performance/2026-12-review.md, finding 1).
# Two things keep its peak down on a small server, which builds while Kainow keeps running:
#  - tsconfig.build.json leaves the tests out (about half of the code): 712 MB at most instead of 1,065 MB;
#  - this stage waits for the web app's build (the line below needs its result), so the two compiles, which BuildKit
#    would otherwise run side by side, never overlap (the web app's type check alone takes 625 MB).
COPY --from=web /build/web/dist/index.html /tmp/web-built.html
# Tests and their helpers are not shipped (helpers a benchmark command imports are compiled with it, and removed here).
RUN npx tsc -p tsconfig.build.json && find dist -name '*.test.js' -delete && rm -rf dist/testing

# --- the server's production dependencies: what the image runs, and what the third-party notices list ---
FROM node:26.15.0-bookworm-slim AS deps
WORKDIR /build
COPY package.json package-lock.json ./
# pdfjs-dist's canvas package lists builds for every platform without saying which C library each needs, so npm
# installs the Alpine (musl) build beside the Debian (glibc) one this image uses; the musl one (32 MB) is never loaded.
RUN npm ci --omit=dev && npm cache clean --force && rm -rf node_modules/@napi-rs/canvas-linux-*-musl

# --- THIRD-PARTY-NOTICES.txt: every production dependency of the server and of the web app, and the PDF fonts ---
# npm ls --omit=dev lists the web app's production dependencies only (what its bundle ships), not its build tools.
FROM node:26.15.0-bookworm-slim AS notices
WORKDIR /n
COPY --from=deps /build/package.json /build/package-lock.json ./server/
COPY --from=deps /build/node_modules ./server/node_modules
COPY --from=web /build/web/package.json /build/web/package-lock.json ./web/
COPY --from=web /build/web/node_modules ./web/node_modules
COPY --from=api /build/dist/notices ./notices
COPY assets/fonts/OFL.txt ./fonts/OFL.txt
COPY assets/licences/vite-MIT.txt ./licences/vite-MIT.txt
COPY assets/licences/exceljs-MIT.txt ./licences/exceljs-MIT.txt
RUN node notices/notices-cli.js "Server=/n/server" "Web app=/n/web" "file:Noto Sans fonts (PDF outputs)|OFL-1.1=/n/fonts/OFL.txt" "file:Vite module-preload helper (web app bundle)|MIT=/n/licences/vite-MIT.txt" "file:exceljs (spreadsheet import)|MIT=/n/licences/exceljs-MIT.txt" > THIRD-PARTY-NOTICES.txt   && grep -q '^== Web app' THIRD-PARTY-NOTICES.txt

# --- what actually runs: production dependencies only, no compiler, no tests, not root ---
FROM node:26.15.0-bookworm-slim AS runtime
ENV NODE_ENV=production
# Debian security fixes released since the base image was built, and no npm/npx/corepack: nothing here runs them (every
# command is `node dist/...`), and npm's own bundled packages carry known vulnerabilities (the CI image scan, review M10).
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app
COPY package.json package-lock.json ./
COPY --from=deps /build/node_modules ./node_modules
COPY --from=api /build/dist ./dist
COPY migrations ./migrations
COPY assets ./assets
COPY --from=web /build/web/dist ./web/dist
# The licence, the copyright notice and the third-party notices travel with the image (AGPL-3.0-only; see NOTICE). The
# server answers them at /LICENSE.txt, /NOTICE.txt and /THIRD-PARTY-NOTICES.txt, linked from the web app's About page.
# app/LICENSE and app/NOTICE are copies of the repository root's (the build context is app/); a test keeps them equal.
COPY LICENSE NOTICE ./
COPY --from=notices /n/THIRD-PARTY-NOTICES.txt ./
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]

# --- the operations image: the same app plus the PostgreSQL 16 client tools (pg_dump, pg_restore, psql) ---
# Debian bookworm's own postgresql-client is version 15 and cannot dump a version 16 server, so it comes from the PostgreSQL project.
# This stage must stay last only if you build without --target; compose.yaml names the target for every service.
FROM runtime AS ops
USER root
RUN apt-get update  && apt-get install -y --no-install-recommends ca-certificates curl gnupg  && install -d /usr/share/postgresql-common/pgdg  && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc  && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list  && apt-get update  && apt-get install -y --no-install-recommends postgresql-client-16  && apt-get purge -y --auto-remove curl gnupg  && rm -rf /var/lib/apt/lists/*
USER node

# --- the updater image: the same app plus git, ssh-keygen (release signatures) and Docker's CLI with its Compose plugin ---
# Docker's CLI and Compose plugin come from Docker's own apt repository, checked with its signed key; their versions are pinned.
# The downloaded key must be exactly one key with Docker's published fingerprint (9DC8 5822 9FC7 DD38 854A E2D8 8D81 803C 0EBF CD88),
# or the build stops: this image holds the Docker socket.
# git and openssh-client are Debian bookworm's (security updates come with the distribution, as for the PostgreSQL client above).
# Compose runs it as the Kainow folder's owner (KAINOW_UID:KAINOW_GID) with the Docker socket's group (10b spec 5.1).
FROM runtime AS updater
USER root
RUN apt-get update  && apt-get install -y --no-install-recommends ca-certificates curl gnupg  && install -m 0755 -d /etc/apt/keyrings  && curl -fsSL -o /etc/apt/keyrings/docker.asc https://download.docker.com/linux/debian/gpg  && { export GNUPGHOME="$(mktemp -d)"; keys="$(gpg --batch --show-keys --with-colons /etc/apt/keyrings/docker.asc | grep -c '^pub:')"; fpr="$(gpg --batch --show-keys --with-colons /etc/apt/keyrings/docker.asc | awk -F: '$1 == "fpr" { print $10; exit }')"; rm -rf "$GNUPGHOME"; unset GNUPGHOME; if [ "$keys" != 1 ] || [ "$fpr" != 9DC858229FC7DD38854AE2D88D81803C0EBFCD88 ]; then echo "Docker's apt key is not the expected key 9DC8 5822 9FC7 DD38 854A E2D8 8D81 803C 0EBF CD88; the build stops." >&2; exit 1; fi; }  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" > /etc/apt/sources.list.d/docker.list  && apt-get update  && apt-get install -y --no-install-recommends git openssh-client libnss-wrapper docker-ce-cli=5:29.10.0-1~debian.12~bookworm docker-compose-plugin=5.8.0-1~debian.12~bookworm  && apt-get purge -y --auto-remove curl gnupg  && rm -rf /var/lib/apt/lists/*
# ssh-keygen needs a passwd entry for the user it runs as; the entry point supplies one (see the script).
COPY --chmod=0755 docker/updater-entrypoint.sh /usr/local/bin/kainow-updater-entrypoint
ENTRYPOINT ["kainow-updater-entrypoint"]
USER node
