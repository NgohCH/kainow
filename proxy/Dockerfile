# The optional HTTPS front for Kainow (compose profile `proxy`, review M11): Caddy with the rate-limit module.
# Versions are pinned: change them deliberately. Caddy fetches and renews the HTTPS certificate itself.
FROM caddy:2.11.9-builder AS build
RUN xcaddy build v2.11.9 --with github.com/mholt/caddy-ratelimit@5625512f24f6f59d6f64fb3aafe5eecff0b286db

FROM caddy:2.11.9-alpine
COPY --from=build /usr/bin/caddy /usr/bin/caddy
COPY Caddyfile /etc/caddy/Caddyfile
