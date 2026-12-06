# syntax=docker/dockerfile:1
# SchemaForge editor web container (feature 002; specs/002-local-compose-stack/research.md R1, R6, R7).
# Build context: the repository root (`docker build -f apps/web/Dockerfile .`, or `docker compose build`).

# Base images, pinned by digest (multi-arch index) with the version alongside. Digests looked up on
# 2026-11-06 with `docker buildx imagetools inspect`; Dependabot proposes updates (.github/dependabot.yml).
ARG NODE_IMAGE=node:24.22.2-alpine@sha256:a34ab6d7f6f4813f4d0c5469d74685604b962fbdbf5793a7bc7b4998ecb867c8
ARG CADDY_IMAGE=caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

# ---------------------------------------------------------------------------------------------
# Build stage: install from the committed lockfile only, then build the editor.
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true
# pnpm at the exact version pinned in the root package.json "packageManager" field.
RUN corepack enable

# Manifests first, so dependency installation is cached until they change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/design-tokens/package.json packages/design-tokens/
# Fails if pnpm-lock.yaml does not match the manifests (FR-019).
RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages/ packages/
COPY apps/web/ apps/web/
RUN pnpm --filter web build \
 && node apps/web/security/render-caddy-snippet.ts /app/security-headers.caddy

# ---------------------------------------------------------------------------------------------
# Runtime stage: Caddy serving the static build. No Node, no build tools.
FROM ${CADDY_IMAGE} AS runtime
# CVE-2026-124709 (OpenSSL, HIGH): the pinned Caddy image ships libcrypto3/libssl3 3.5.9-r0; the fix
# is 3.5.9-r2. Caddy itself doesn't link OpenSSL (Go TLS); the libraries come with the Alpine base.
# Remove once the pinned Caddy image ships >= 3.5.9-r2.
# CVE-2026-140044 (BusyBox, HIGH): the Alpine base's busybox, busybox-binsh and ssl_client
# 1.37.0-r31; fixed in 1.37.0-r32 (Trivy, PR #24, 2026-12-07). Remove once Caddy's image ships it.
RUN apk add --no-cache --upgrade 'libcrypto3>=3.5.9-r2' 'libssl3>=3.5.9-r2' \
      'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32'
COPY --from=build /app/apps/web/dist /srv
COPY apps/web/deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/security-headers.caddy /etc/caddy/security-headers.caddy
# Least privilege (FR-011, FR-012): an unprivileged user, and Caddy's state in /tmp, which Compose
# mounts as a tmpfs because the root filesystem is read-only. Port 8080 needs no capability.
ENV XDG_DATA_HOME=/tmp/caddy-data XDG_CONFIG_HOME=/tmp/caddy-config
USER 10001:10001
EXPOSE 8080
# Default command from the base image: caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
