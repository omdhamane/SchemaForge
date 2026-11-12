# SchemaForge sandbox database server (feature 005; research R2 – R4, ADR-0012).
# Build context: this directory. Compose builds it for sandbox-db, and the worker's integration
# tests build the same image with Testcontainers (classic builder: no BuildKit-only features).
#
# PostgreSQL 17 where sandbox runs execute. It holds no application data and nothing persistent:
# the data directory is a size-limited tmpfs, initialized at every start. Every extension except
# plpgsql is removed, so dblink, postgres_fdw, file_fdw, adminpack and the rest don't exist even
# for sandbox_admin (research R3, defence in depth).

# Same pinned image as the golden-SQL check (ADR-0009) and the 004 databases.
ARG POSTGRES_IMAGE=postgres:17-alpine@sha256:3540c0362c809df084ffac0ae69fe794515f9de92692f02178bcdce0ef0302ac
FROM ${POSTGRES_IMAGE}

COPY sf-entrypoint.sh /usr/local/bin/sf-entrypoint.sh
COPY initdb/10-sandbox.sh /docker-entrypoint-initdb.d/10-sandbox.sh

# Remove every extension but plpgsql: its control and SQL files, and the module of the same
# name. Then the run as postgres (70:70) from the start, like infra/postgres: no gosu.
RUN set -eu; \
    share=/usr/local/share/postgresql/extension; lib=/usr/local/lib/postgresql; \
    for control in "$share"/*.control; do \
      name=$(basename "$control" .control); \
      [ "$name" = plpgsql ] && continue; \
      rm -f "$share/$name".control "$share/$name"--*.sql "$lib/$name.so"; \
    done; \
    test "$(ls "$share"/*.control)" = "$share/plpgsql.control"; \
    rm -f /usr/local/bin/gosu; \
    chmod 0555 /usr/local/bin/sf-entrypoint.sh /docker-entrypoint-initdb.d/10-sandbox.sh; \
    install -d -o 70 -g 70 -m 0750 /run/sf-sandbox-db

# The data directory is a subdirectory of the tmpfs mount, so initdb creates it and owns it
# whatever owner the runtime gives the tmpfs itself.
ENV PGDATA=/var/lib/postgresql/data/pgdata

USER 70:70
ENTRYPOINT ["sf-entrypoint.sh"]
CMD ["postgres"]
