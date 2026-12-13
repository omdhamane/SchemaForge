# syntax=docker/dockerfile:1
# Telemetry collector for the local stack (feature 003; ADR-0008). The configuration is baked into
# the image instead of mounted: Compose file `configs:` are bind mounts outside Swarm, which the
# stack's hardening rules forbid (no host directories mounted).
# 0.167.0 (2026-12-11): otelcol-contrib built with Go 1.27.5, which fixes CVE-2026-97054.
ARG COLLECTOR_IMAGE=otel/opentelemetry-collector-contrib:0.167.0@sha256:f563e1c93442c64c14b6922c9ec92ef611b74af509987e17014e685d64f2b8d0
FROM ${COLLECTOR_IMAGE}
COPY infra/otel/collector.yaml /etc/otelcol-contrib/config.yaml
# Feature 005: the sandbox worker's own collector runs this image with --config=…/sandbox.yaml.
COPY infra/otel/sandbox.yaml /etc/otelcol-contrib/sandbox.yaml
# The image's own non-root user (10001) and entrypoint are kept.
USER 10001:10001
