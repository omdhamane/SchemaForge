#!/bin/sh
# SQL Worksheet (feature 018, ADR-0018). Runs after 10-sandbox.sh, once per start, on the fresh
# data directory, as the bootstrap superuser.
#
# - GRANT SET ON PARAMETER temp_file_limit TO sandbox_admin: temp_file_limit is superuser-only,
#   so without this the worker couldn't give each read-only role a lower default (64 MB) than
#   the cluster's 256 MB. The role itself still can't change it.
# - sf_worksheet_template: worksheet databases are cloned from it. PUBLIC can't read the catalog
#   views and functions that name other databases, roles and sessions, or show locks and
#   settings. Catalog ACLs live in each database, and sandbox_admin isn't a superuser, so a
#   database cloned from template0 couldn't be hardened afterwards; a prepared template carries
#   the ACLs over. Nobody can connect to the template itself (CONNECT revoked, and pg_hba.conf
#   lets no one but sandbox_admin into a database not named run_<id>).
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
GRANT SET ON PARAMETER temp_file_limit TO sandbox_admin;
CREATE DATABASE sf_worksheet_template TEMPLATE template0 ENCODING 'UTF8' IS_TEMPLATE true;
REVOKE ALL ON DATABASE sf_worksheet_template FROM PUBLIC;
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname sf_worksheet_template <<'SQL'
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE SELECT ON
  pg_catalog.pg_database, pg_catalog.pg_roles, pg_catalog.pg_user, pg_catalog.pg_auth_members,
  pg_catalog.pg_db_role_setting, pg_catalog.pg_shdescription, pg_catalog.pg_shseclabel,
  pg_catalog.pg_tablespace, pg_catalog.pg_stat_activity, pg_catalog.pg_stat_database,
  pg_catalog.pg_stat_database_conflicts, pg_catalog.pg_locks, pg_catalog.pg_settings,
  pg_catalog.pg_stat_ssl, pg_catalog.pg_stat_gssapi, pg_catalog.pg_prepared_xacts
FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION
  pg_catalog.pg_stat_get_activity(integer), pg_catalog.pg_get_userbyid(oid),
  pg_catalog.pg_tablespace_databases(oid), pg_catalog.pg_stat_get_backend_activity(integer),
  pg_catalog.pg_stat_get_backend_dbid(integer), pg_catalog.pg_stat_get_backend_userid(integer),
  pg_catalog.pg_stat_get_backend_pid(integer), pg_catalog.pg_stat_get_backend_idset(),
  pg_catalog.pg_lock_status(), pg_catalog.pg_show_all_settings()
FROM PUBLIC;
SQL
