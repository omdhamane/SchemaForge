#!/bin/sh
# Every start of sandbox-db (feature 005, research R2, R8): a fresh data directory on tmpfs, and
# fresh passwords. Nothing is committed, no .env is needed, and nothing survives a restart.
#
#   /run/sf-sandbox-db/admin   sandbox_admin's password (0440, group 70); the worker mounts this
#                              volume read-only with supplementary group 70
#   /var/run/postgresql/.sf-superuser
#                              postgres's password; on the socket tmpfs, never shared, and useless
#                              over the network: pg_hba.conf rejects every postgres login there
#
# The passwords are never printed.
set -eu

new_secret() {
  # 32 random bytes, base64url without padding (43 characters).
  head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n'
}

shared=/run/sf-sandbox-db
(
  umask 0227
  new_secret > "$shared/.admin.tmp"
)
mv "$shared/.admin.tmp" "$shared/admin"

private=/var/run/postgresql/.sf-superuser
(
  umask 0077
  new_secret > "$private"
)
export POSTGRES_PASSWORD_FILE="$private"
exec docker-entrypoint.sh "$@"
