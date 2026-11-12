# syntax=docker/dockerfile:1
# Telemetry collector for the local stack (feature 003; ADR-0008). The configuration is baked into
# the image instead of mounted: Compose file `configs:` are bind mounts outside Swarm, which the
# stack's hardening rules forbid (no host directories mounted).
ARG COLLECTOR_IMAGE=otel/opentelemetry-collector-contrib:0.165.0@sha256:e40d61f10c9a617cca1ffd1be4d7e2b3a4b0f0001798ff07e58cabe82e618cea
FROM ${COLLECTOR_IMAGE}
COPY infra/otel/collector.yaml /etc/otelcol-contrib/config.yaml
# Feature 005: the sandbox worker's own collector runs this image with --config=…/sandbox.yaml.
COPY infra/otel/sandbox.yaml /etc/otelcol-contrib/sandbox.yaml
# The image's own non-root user (10001) and entrypoint are kept.
USER 10001:10001
