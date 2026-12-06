# syntax=docker/dockerfile:1
# SchemaForge schema engine (feature 003; specs/003-schema-engine/research.md R1, R10).
# Build context: the repository root (`docker compose build schema-engine`).

# Base images pinned by digest with the version alongside (looked up 2026-11-08).
ARG UV_IMAGE=ghcr.io/astral-sh/uv:0.13.7@sha256:96f40d3904aad8d0bd010539001d36c8e2188b981e1334471a90c4a1d93bb490
ARG PYTHON_IMAGE=python:3.13-alpine@sha256:9ef1a599f863231c3d91e941389bfdc4a2d6070557243d54df1a4e57015b960e

FROM ${UV_IMAGE} AS uv

# ---------------------------------------------------------------------------------------------
# Build stage: the locked runtime dependencies and the engine itself into /app/.venv.
FROM ${PYTHON_IMAGE} AS build
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy UV_COMPILE_BYTECODE=0 \
    UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /src
COPY services/schema-engine/pyproject.toml services/schema-engine/uv.lock ./
# Fails if uv.lock does not match pyproject.toml. Dependencies first, for layer caching.
RUN uv sync --frozen --no-dev --no-install-project
COPY services/schema-engine/src ./src
# uv's cache note (it holds a timestamp) and its RECORD line aren't used at runtime; removing
# them keeps rebuilds identical (infra/compose/check-reproducible.mjs).
RUN uv sync --frozen --no-dev --no-editable \
 && find /app/.venv -name uv_cache.json -delete \
 && find /app/.venv -name RECORD -exec sed -i '/uv_cache\.json/d' {} +

# ---------------------------------------------------------------------------------------------
# Runtime stage: Python and the virtual environment only. pip, setuptools and ensurepip are
# removed: the runtime installs nothing, and their vendored packages carry the base image's
# HIGH findings (research R10).
FROM ${PYTHON_IMAGE} AS runtime
# CVE-2026-124709 (OpenSSL, HIGH): the pinned base image ships libcrypto3/libssl3 3.5.9-r0;
# every current tag of it still does (checked 2026-12-02). Upgrade to the fixed Alpine package;
# remove this once the pinned base image ships >= 3.5.9-r2.
# CVE-2026-140044 (BusyBox, HIGH): Alpine 3.24's busybox, busybox-binsh and ssl_client
# 1.37.0-r31; fixed in 1.37.0-r32 (Trivy, PR #24, 2026-12-06). Remove once the base ships it.
RUN apk add --no-cache --upgrade 'libcrypto3>=3.5.9-r2' 'libssl3>=3.5.9-r2' \
      'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32' \
 && (python -m pip uninstall -y pip setuptools || true) \
 && rm -rf /usr/local/lib/python3.13/ensurepip /usr/local/bin/pip /usr/local/bin/pip3* \
 # The service credential directory: a new named volume takes this ownership (ADR-0007).
 && mkdir -p /run/sf-identity \
 && chown 10001:10001 /run/sf-identity \
 && chmod 0750 /run/sf-identity
COPY --from=build /app/.venv /app/.venv
# The shared contract files the engine reads (canonical schema, reserved keywords).
COPY packages/contracts/canonical-schema /app/contracts/canonical-schema
COPY packages/contracts/naming /app/contracts/naming
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SF_CONTRACTS_DIR=/app/contracts \
    SF_IDENTITY_FILE=/run/sf-identity/token
USER 10001:10001
EXPOSE 8000
# Uvicorn's own access log includes query strings; the engine writes its own request log.
CMD ["uvicorn", "schema_engine.api.app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
