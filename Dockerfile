# syntax=docker/dockerfile:1
#
# eSign by Opsenq - single-image deployment.
#
# This is intentionally the only Dockerfile in the repository. Blink's scanner
# picks the root Dockerfile when it is the only one and the quality score is
# 8 or more (USE_EXISTING), so it is used as committed. One container runs:
#   - the React client built here and served by the internal Caddy edge,
#   - the Parse Server / Express API on 127.0.0.1:8080,
#   - MongoDB on 127.0.0.1:27017 with data in the persistent /data volume,
#   - LibreOffice for DOCX -> PDF conversion.
# Caddy listens on ${PORT:-3000}; Blink sets PORT and terminates TLS in front.

ARG NODE_IMAGE=node:22-bookworm

# ---------------------------------------------------------------------------
# 1. Client (Vite). Build-time VITE_* defaults can be overridden with
#    --build-arg. Values that must follow the deployment (server URL, auth
#    mode, parent/support URLs) are written to build/env.js at container start.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS client
WORKDIR /src
ARG VITE_APPID=esign
ARG VITE_EXTERNAL_AUTH_MODE=true
ARG VITE_PARENT_APP_URL=https://utility.opsenq.com
ARG VITE_SUPPORT_URL=https://opsenq.com/support
ENV VITE_APPID=${VITE_APPID} \
    VITE_EXTERNAL_AUTH_MODE=${VITE_EXTERNAL_AUTH_MODE} \
    VITE_PARENT_APP_URL=${VITE_PARENT_APP_URL} \
    VITE_SUPPORT_URL=${VITE_SUPPORT_URL}
COPY apps/OpenSign/package.json apps/OpenSign/package-lock.json apps/OpenSign/.npmrc ./
# .npmrc pins legacy-peer-deps=true (npm 10's strict resolver fails on the
# vitest/@vitest/ui peer graph); konva and onnxruntime-web are declared in
# package.json, so the lockfile is complete without ignoring peers by hand.
RUN npm ci
COPY apps/OpenSign/ ./
RUN npm run build:docker \
 && sed -i '/<head>/a\<script src="/env.js"></script>' build/index.html

# ---------------------------------------------------------------------------
# 2. API server dependencies. No compile step; the code is copied as-is.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS server
WORKDIR /src
COPY apps/OpenSignServer/package.json apps/OpenSignServer/package-lock.json ./
RUN npm ci --omit=dev
COPY apps/OpenSignServer/ ./

# ---------------------------------------------------------------------------
# 3. Runtime: Node, MongoDB server, LibreOffice, Caddy edge, app, entrypoint.
#    MongoDB is installed from MongoDB's apt repository; no bundled DB files
#    are placed under /data, so Blink mounts its persistent volume there.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg \
      libreoffice-writer \
      fonts-dejavu-core fonts-liberation \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL https://www.mongodb.org/static/pgp/server-7.0.asc | gpg --dearmor -o /usr/share/keyrings/mongodb-server-7.0.gpg \
 && echo "deb [ signed-by=/usr/share/keyrings/mongodb-server-7.0.gpg ] https://repo.mongodb.org/apt/debian bookworm/mongodb-org/7.0 main" > /etc/apt/sources.list.d/mongodb-org-7.0.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends mongodb-org-server \
 && rm -rf /var/lib/apt/lists/*

# Caddy's official image ships a static binary; Blink's own "parts" support
# copies it the same way.
COPY --from=caddy:2 /usr/bin/caddy /usr/bin/caddy

WORKDIR /app
ENV NODE_ENV=production \
    HOME=/tmp

COPY --from=server /src /app/server
COPY --from=client /src/build /app/client/build
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY docker/entrypoint.sh /usr/local/bin/opensign-entrypoint.sh
RUN chmod +x /usr/local/bin/opensign-entrypoint.sh \
 && chown -R node:node /app

# The entrypoint starts as root only to make /data usable for an arbitrary
# volume owner, then drops to the unprivileged "node" user (uid 1000) before
# starting mongod, the API and Caddy.
LABEL org.opencontainers.image.title="eSign by Opsenq" \
      org.opencontainers.image.description="OpenSign client + Parse Server + MongoDB + Caddy in one container" \
      org.opencontainers.image.vendor="Opsenq" \
      org.opencontainers.image.source="https://github.com/Opsenq/OpenSign"

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

ENTRYPOINT ["/usr/local/bin/opensign-entrypoint.sh"]
