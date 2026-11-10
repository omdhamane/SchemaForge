# SchemaForge PostgreSQL 17 for the domain services (feature 004; ADR-0010, research R2, R3, R15).
# Build context: this directory. Compose builds it for identity-db and project-db, and the
# services' integration tests build the same image with Testcontainers (classic builder, so this
# file uses no BuildKit-only features such as COPY --chmod).

# Same pinned image as the golden-SQL check (ADR-0009).
ARG POSTGRES_IMAGE=postgres:17-alpine@sha256:3540c0362c809df084ffac0ae69fe794515f9de92692f02178bcdce0ef0302ac
FROM ${POSTGRES_IMAGE}

COPY sf-entrypoint.sh /usr/local/bin/sf-entrypoint.sh
COPY initdb/10-roles.sh /docker-entrypoint-initdb.d/10-roles.sh

# The container runs as postgres (70:70) from the start, so the entrypoint never switches user:
# gosu is unused, and removing it removes a frequent source of image-scan findings. A new
# credentials volume inherits /run/sf-db's owner and mode.
RUN rm -f /usr/local/bin/gosu \
 && chmod 0555 /usr/local/bin/sf-entrypoint.sh /docker-entrypoint-initdb.d/10-roles.sh \
 && install -d -o 70 -g 70 -m 0750 /run/sf-db

USER 70:70
ENTRYPOINT ["sf-entrypoint.sh"]
CMD ["postgres"]
