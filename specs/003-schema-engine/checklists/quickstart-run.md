# Quickstart run log: feature 003

Evidence for [quickstart.md](../quickstart.md) and the tasks that record results here
(Constitution V.8). Each entry says where and when it ran. "Local" means the reference laptop
(Windows 11, Docker Desktop 4.98, Engine 29.9.2).

## §2 Golden SQL on a disposable PostgreSQL 17 (T048, T049, T035a)

**Local, 2026-11-08** — `pnpm sql:verify`:

- PostgreSQL 17.11 in `postgres:17-alpine@sha256:3540c036…` (disposable container, no volume, no
  published port).
- 23 golden scripts applied, 0 failures. For each script the database held exactly the model's
  tables, and every PK, UQ, FK and index name was set explicitly by the script (perf fixture: 100
  tables, 342 names).
- `valid/default-with-backslash` was also applied in a session started with
  `-c standard_conforming_strings=off`. The table was created, `customer` still existed, and the
  default read back as `\';DROP TABLE customer;--`.
- Negative controls (temporary edits, reverted):
  - with the `SET LOCAL standard_conforming_strings` line removed, the off-session run failed
    (syntax error at the injected `;`);
  - with one `CONSTRAINT <name>` removed, the check reported `employee_manager_id_fkey` as a name
    PostgreSQL invented.

**CI `sql-golden` job**: not run yet (runs on the next push to a pull request). The first green run
gets recorded here.
