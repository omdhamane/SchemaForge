#!/bin/sh
# Generates this database's passwords on the first start of its credentials volume (research R3),
# then hands over to the official entrypoint. Nothing is committed, and no .env is needed.
#
#   /run/sf-db/owner/password      the migrator's role  <prefix>_owner  (mounted only into *-migrate)
#   /run/sf-db/app/password        the service's role   <prefix>_app    (mounted only into the service)
#   /run/sf-db/superuser/password  postgres; never mounted anywhere else
#
# Directories are 0750 and files 0440, group 70: the service and migrator containers get
# supplementary group 70 to read their one subpath. The passwords are never printed.
set -eu

dir=/run/sf-db
for role in owner app superuser; do
  mkdir -p -m 0750 "$dir/$role"
  if [ ! -s "$dir/$role/password" ]; then
    # 32 random bytes, base64url without padding (43 characters).
    (
      umask 0227
      head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n' > "$dir/$role/.password.tmp"
    )
    mv "$dir/$role/.password.tmp" "$dir/$role/password"
  fi
done

export POSTGRES_PASSWORD_FILE="$dir/superuser/password"
exec docker-entrypoint.sh "$@"
