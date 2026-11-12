#!/bin/sh
# First initialization only (docker-entrypoint-initdb.d): the owner and app roles of research R2.
#   ${SF_DB_PREFIX}_owner  owns the database and the public schema; used only by the migrator
#   ${SF_DB_PREFIX}_app    login with CONNECT and schema USAGE; table rights come from migrations
# PUBLIC loses every right on the database and the schema.
set -eu

: "${SF_DB_PREFIX:?SF_DB_PREFIX is required, e.g. identity or projects}"
owner="${SF_DB_PREFIX}_owner"
app="${SF_DB_PREFIX}_app"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner="$owner" -v app="$app" -v db="$POSTGRES_DB" \
  -v owner_password="$(cat /run/sf-db/owner/password)" \
  -v app_password="$(cat /run/sf-db/app/password)" <<'SQL'
CREATE ROLE :"owner" LOGIN PASSWORD :'owner_password';
CREATE ROLE :"app" LOGIN PASSWORD :'app_password';
ALTER DATABASE :"db" OWNER TO :"owner";
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO :"owner", :"app";
\connect :"db"
ALTER SCHEMA public OWNER TO :"owner";
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"app";
SQL
