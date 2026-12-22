# SchemaForge PostgreSQL 17 for the domain services (feature 004; ADR-0010, research R2, R3, R15).
# Build context: this directory. Compose builds it for identity-db and project-db, and the
# services' integration tests build the same image with Testcontainers (classic builder, so this
# file uses no BuildKit-only features such as COPY --chmod).

# Same pinned image as the golden-SQL check (ADR-0009).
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
