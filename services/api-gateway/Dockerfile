# syntax=docker/dockerfile:1
# SchemaForge API gateway (feature 003; specs/003-schema-engine/research.md R2, R10).
# Build context: the repository root (`docker compose build api-gateway`).

# Pinned by digest with the version alongside (same Node image as apps/web/Dockerfile).
ARG NODE_IMAGE=node:24.22.2-alpine@sha256:a34ab6d7f6f4813f4d0c5469d74685604b962fbdbf5793a7bc7b4998ecb867c8

# ---------------------------------------------------------------------------------------------
# Build stage: install from the committed lockfile, compile, then keep production dependencies.
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY services/api-gateway/package.json services/api-gateway/
# Fails if pnpm-lock.yaml does not match the manifests.
RUN pnpm install --frozen-lockfile --filter api-gateway
COPY services/api-gateway/ services/api-gateway/
# pnpm's install metadata (.modules.yaml) holds timestamps and isn't used at runtime; removing it
# keeps rebuilds identical (infra/compose/check-reproducible.mjs).
RUN pnpm --filter api-gateway build \
 && pnpm --filter api-gateway deploy --legacy --prod /out \
 && rm -rf /out/src /out/tests /out/tsconfig*.json /out/vitest.config.ts /out/Dockerfile \
 && rm -f /out/node_modules/.modules.yaml

# ---------------------------------------------------------------------------------------------
# Runtime stage: Node and the compiled gateway only. npm, corepack and yarn are removed: the
# runtime installs nothing, and their bundled packages carry the base image's HIGH findings
# (research R10).
FROM ${NODE_IMAGE} AS runtime
# CVE-2026-124709 (OpenSSL, HIGH): the pinned base image ships libcrypto3/libssl3 3.5.9-r0;
# every current tag of it still does (checked 2026-12-02). Upgrade to the fixed Alpine package;
# remove this once the pinned base image ships >= 3.5.9-r2.
# CVE-2026-140044 (BusyBox, HIGH): Alpine 3.24's busybox, busybox-binsh and ssl_client
# 1.37.0-r31; fixed in 1.37.0-r32 (Trivy, PR #24, 2026-12-06). Remove once the base ships it.
RUN apk add --no-cache --upgrade 'libcrypto3>=3.5.9-r2' 'libssl3>=3.5.9-r2' \
      'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32' \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build /out ./
ENV NODE_ENV=production PORT=8081
USER 10001:10001
EXPOSE 8081
CMD ["node", "dist/index.js"]
