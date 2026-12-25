#!/bin/sh
# Runs once per start, on the fresh data directory (feature 005; contracts/execution.md §2).
#
# - sandbox_admin: LOGIN CREATEDB CREATEROLE, not superuser, member of pg_signal_backend only.
#   PostgreSQL 16+ gives a CREATEROLE role admin rights only over the roles it creates, so it can
#   manage run roles and nothing else.
# - No database but its own is open to a run role: CONNECT on postgres and template1 is revoked
#   from PUBLIC (run databases are created from template0 and opened per role by the worker).
# - pg_hba.conf: sandbox_admin into postgres and the run databases it owns (it grants the run
#   role its schema rights there), each role only into the database of the same name
#   (`sameuser`), and a worksheet's ro_<id> role into run_<id> databases (feature 018), with
#   SCRAM, from the sandbox network; everything else, including postgres
#   over the network, is rejected. The local socket keeps peer authentication for this script and
#   the health check.
set -eu

admin_password=$(cat /run/sf-sandbox-db/admin)

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v admin_password="$admin_password" <<'SQL'
CREATE ROLE sandbox_admin LOGIN CREATEDB CREATEROLE NOSUPERUSER NOREPLICATION NOBYPASSRLS
  PASSWORD :'admin_password';
GRANT pg_signal_backend TO sandbox_admin;
REVOKE CONNECT, TEMPORARY ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT, TEMPORARY ON DATABASE template1 FROM PUBLIC;
GRANT CONNECT ON DATABASE postgres TO sandbox_admin;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SQL

cat > "$PGDATA/pg_hba.conf" <<'HBA'
# SchemaForge sandbox-db (feature 005, contracts/execution.md §2). Written at every start.
# First match wins: postgres is rejected over the network before `sameuser` could match it.
# Feature 018 (ADR-0018): a worksheet's read-only role ro_<id> may reach run_<id> databases
# only; `sameuser` can't express that, and CONNECT (granted on its own database) decides which.
# TYPE  DATABASE               USER                 ADDRESS   METHOD
local   all                    postgres                       peer
host    all                    postgres             all       reject
host    all                    sandbox_admin        samenet   scram-sha-256
host    /^run_[0-9a-f]{32}$    /^ro_[0-9a-f]{32}$   samenet   scram-sha-256
host    sameuser               all                  samenet   scram-sha-256
host    all                    all                  all       reject
HBA

cat >> "$PGDATA/postgresql.conf" <<'CONF'

# SchemaForge sandbox-db (feature 005, research R4).
listen_addresses = '*'
max_connections = 12
password_encryption = scram-sha-256
shared_buffers = 128MB
log_min_messages = warning
log_connections = off
log_disconnections = off
# Temporary files per session (research R4). Only a superuser can change it, so a script can't
# raise it; set here because sandbox_admin, not a superuser, can't set it on a role.
temp_file_limit = 256MB
# Run roles also get statement_timeout, transaction_timeout, lock_timeout and work_mem as role
# defaults; the worker's own deadline is what actually bounds a run.
CONF
