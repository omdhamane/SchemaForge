# SchemaForge sandbox database server (feature 005; research R2 – R4, ADR-0012).
# Build context: this directory. Compose builds it for sandbox-db, and the worker's integration
# tests build the same image with Testcontainers (classic builder: no BuildKit-only features).
#
# PostgreSQL 17 where sandbox runs execute. It holds no application data and nothing persistent:
# the data directory is a size-limited tmpfs, initialized at every start. Every extension except
# plpgsql is removed, so dblink, postgres_fdw, file_fdw, adminpack and the rest don't exist even
# for sandbox_admin (research R3, defence in depth).

# Same pinned image as the golden-SQL check (ADR-0009) and the 004 databases.
ARG POSTGRES_IMAGE=postgres:17-alpine@sha256:526f86d93c6ea08fd3f1fe5605650cacc781b2c6013169a0ad8f42c7d3d84f32
FROM ${POSTGRES_IMAGE}

# CVE-2026-124709 (OpenSSL) and CVE-2026-11979, CVE-2026-86138 - CVE-2026-86144 (libxml2), all
# HIGH: postgres:17-alpine ships libcrypto3/libssl3 3.5.9-r0 and libxml2 2.13.9-r2, and every
# current digest still does (checked 2026-12-02). Upgrade to the fixed Alpine packages; remove
# this once the pinned base image ships them (libcrypto3/libssl3 >= 3.5.9-r2, libxml2 >= 2.13.9-r5).
# CVE-2026-140044 (BusyBox, HIGH): busybox, busybox-binsh and ssl_client 1.37.0-r31; fixed in
# 1.37.0-r32 (Trivy, PR #24, 2026-12-07). Remove once the pinned base image ships it.
# CVE-2026-137717 (krb5 KDC stack exhaustion, HIGH): krb5-libs 1.22.3-r0; fixed in 1.22.4-r0
# (Trivy, PR #36, 2026-12-20). Remove once the pinned base image ships it.
RUN apk add --no-cache --upgrade 'libcrypto3>=3.5.9-r2' 'libssl3>=3.5.9-r2' 'libxml2>=2.13.9-r5' \
      'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32' \
      'krb5-libs>=1.22.4-r0'

COPY sf-entrypoint.sh /usr/local/bin/sf-entrypoint.sh
COPY initdb/10-sandbox.sh /docker-entrypoint-initdb.d/10-sandbox.sh
# Feature 018 (ADR-0018): the hardened worksheet template and GRANT SET ON PARAMETER.
COPY initdb/20-worksheet.sh /docker-entrypoint-initdb.d/20-worksheet.sh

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
    chmod 0555 /usr/local/bin/sf-entrypoint.sh /docker-entrypoint-initdb.d/10-sandbox.sh \
      /docker-entrypoint-initdb.d/20-worksheet.sh; \
    install -d -o 70 -g 70 -m 0750 /run/sf-sandbox-db

# The data directory is a subdirectory of the tmpfs mount, so initdb creates it and owns it
# whatever owner the runtime gives the tmpfs itself.
ENV PGDATA=/var/lib/postgresql/data/pgdata

USER 70:70
ENTRYPOINT ["sf-entrypoint.sh"]
CMD ["postgres"]
