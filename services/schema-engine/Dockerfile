# syntax=docker/dockerfile:1
# SchemaForge schema engine (feature 003; specs/003-schema-engine/research.md R1, R10).
# Build context: the repository root (`docker compose build schema-engine`).

# Base images pinned by digest with the version alongside (looked up 2026-11-08).
ARG UV_IMAGE=ghcr.io/astral-sh/uv:0.13.7@sha256:96f40d3904aad8d0bd010539001d36c8e2188b981e1334471a90c4a1d93bb490
# python:3.13-alpine as of 2026-12-11: Alpine 3.25.0 (OpenSSL 3.5.10, BusyBox 1.38.0, ncurses
# 6.6_p20261114, musl 1.2.6-r7, sqlite 3.54.1), clearing the Trivy findings of the 3.24.4 build.
ARG PYTHON_IMAGE=python:3.13-alpine@sha256:b47659d21a60135f52f162f9a9234784dcef99bdbaf6cd57c8486bfd0eddb29d

FROM ${UV_IMAGE} AS uv

# ---------------------------------------------------------------------------------------------
# libpg_query (feature 018, ADR-0018): PostgreSQL 17's parser as a shared library, for the SQL
# Worksheet's query gate. Built from the pinned source tarball in native/libpg_query.lock, in its
# own stage, so the runtime image has no compiler. Only libpg_query.so and its licence leave it.
FROM ${PYTHON_IMAGE} AS libpg_query
COPY services/schema-engine/native/libpg_query.lock /tmp/libpg_query.lock
# Fixes any embedded build date, so the stripped library is identical in every build.
ENV SOURCE_DATE_EPOCH=0
RUN apk add --no-cache 'build-base>=0.5' \
 && url="$(sed -n 's/^url=//p' /tmp/libpg_query.lock)" \
 && sha="$(sed -n 's/^sha256=//p' /tmp/libpg_query.lock)" \
 && wget -q -O /tmp/src.tgz "$url" \
 && printf '%s  %s\n' "$sha" /tmp/src.tgz > /tmp/src.sha256 \
 && sha256sum -c /tmp/src.sha256 \
 && mkdir /tmp/src && tar -xzf /tmp/src.tgz -C /tmp/src --strip-components=1 \
 && make -C /tmp/src -j"$(nproc)" build_shared \
 && strip --strip-all /tmp/src/libpg_query.so \
 && install -D -m 0444 /tmp/src/libpg_query.so /out/lib/libpg_query.so \
 && install -D -m 0444 /tmp/src/LICENSE /out/licenses/libpg_query.LICENSE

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
# (The OpenSSL and BusyBox upgrades for CVE-2026-124709 and CVE-2026-140044 are gone: the
# Alpine 3.25.0 base ships the fixed packages.)
# CVE-2026-124747 (BusyBox wget, HIGH): the base ships busybox, busybox-binsh and ssl_client
# 1.38.0-r9; fixed in 1.38.0-r12. No fixed python:3.13-alpine digest yet (checked 2026-12-20:
# the current one, on Alpine 3.25.1, still ships 1.38.0-r9). Drop this when the base has it.
# CVE-2026-119586 (SQLite .recover, HIGH): sqlite-libs 3.54.1-r0; fixed in 3.54.1-r1. The
# current python:3.13-alpine digest still ships 3.54.1-r0 (checked 2026-12-20).
RUN apk add --no-cache --upgrade \
      'busybox>=1.38.0-r12' 'busybox-binsh>=1.38.0-r12' 'ssl_client>=1.38.0-r12' \
      'sqlite-libs>=3.54.1-r1' \
 && (python -m pip uninstall -y pip setuptools || true) \
 && rm -rf /usr/local/lib/python3.13/ensurepip /usr/local/bin/pip /usr/local/bin/pip3* \
 # The service credential directory: a new named volume takes this ownership (ADR-0007).
 && mkdir -p /run/sf-identity \
 && chown 10001:10001 /run/sf-identity \
 && chmod 0750 /run/sf-identity
COPY --from=build /app/.venv /app/.venv
COPY --from=libpg_query /out/lib /app/lib
COPY --from=libpg_query /out/licenses /app/licenses
# The shared contract files the engine reads (canonical schema, reserved keywords).
COPY packages/contracts/canonical-schema /app/contracts/canonical-schema
COPY packages/contracts/naming /app/contracts/naming
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SF_CONTRACTS_DIR=/app/contracts \
    SF_IDENTITY_FILE=/run/sf-identity/token \
    SF_PG_QUERY_LIB=/app/lib/libpg_query.so
USER 10001:10001
EXPOSE 8000
# Uvicorn's own access log includes query strings; the engine writes its own request log.
CMD ["uvicorn", "schema_engine.api.app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
