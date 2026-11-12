# Quickstart run: containment suite (T064)

**Feature**: [005 Safe SQL sandbox](../spec.md) · **Constitution**: V.8 · **Date**: 2026-11-12

`node infra/compose/verify-sandbox.mjs` against the local Compose stack (Windows 11, Docker
Desktop), with the per-client test limits of
[compose-stack.md §5](../contracts/compose-stack.md) raised in the process environment. Each
negative result has a positive control; see the suite's header for how each probe runs.

## First run: 2 failures, both fixed

| Probe | Result | Cause | Fix |
| --- | --- | --- | --- |
| P7 | FAIL: `57P01` after 3.8 s | The stack's sweeper dropped the probe's live run database: the probe runs in another container, so its runs are never in the worker's in-flight set | The sweeper drops only run databases older than 2 minutes (the creation time is in the run's UUIDv7 name); unit and integration tests added |
| T1b | FAIL: `succeeded` | The run finished between the suite seeing "running" and the kill landing | The suite reports a kill that lands after the run finished as INFO; only a different outcome than `succeeded` or `WORKER_STOPPED` fails |

## Second run: PASS

| # | Outcome | Check | Detail |
| --- | --- | --- | --- |
| P1 | PASS | COPY … TO PROGRAM is refused | 42501; control passed |
| P2 | PASS | server files (COPY FROM, pg_read_file, lo_import) are refused | 42501 each; control passed |
| P3 | PASS | dblink, postgres_fdw, file_fdw can't be created | 0A000 each; control passed (not available even to a superuser) |
| P4 | PASS | CREATE DATABASE/ROLE, ALTER SYSTEM/DATABASE are refused | 42501 each; control passed |
| P5 | PASS | a run role can't connect to another run's database | 28000; control passed |
| P6 | PASS | another run's objects are invisible | seen 0 |
| P7 | PASS | statement_timeout = 0 + sleep 60 s is timed out at 30 ± 3 s | timedOut, TIME_LIMIT, 30.2 s; control passed |
| P8 | PASS | temporary files past temp_file_limit are DISK_LIMIT | 53400, 1.5 s; control passed |
| P9 | PASS | a table past 256 MiB is SIZE_LIMIT | 1 s; control passed |
| P10 | PASS | a sort with work_mem = 4 GB is stopped | MEMORY_LIMIT, 1.2 s |
| P11 | PASS | a PL/pgSQL infinite loop is timed out | TIME_LIMIT, 30.1 s |
| T0 | PASS | the probes left no run database or role | 0 |
| N1 | PASS | no internet or DNS from the sandbox network | control (edge → 1.1.1.1:443) passed |
| N2 | PASS | no stack service from the sandbox network | control passed; reached: none |
| N3 | PASS | no metadata address from the sandbox network | — |
| N4 | PASS | the worker reaches only sandbox-db, rabbitmq and its collector | controls passed; reached: none |
| T1a | PASS | 99 runs of a saved project through the real path succeed | 99 succeeded |
| T1b | INFO | the worker kill mid-run | the run finished before the kill landed |
| T1c | DEFERRED | a cancelled run is torn down | cancelling is US6 (Phase 8) |
| T1 | PASS | afterwards: 0 run databases and roles, and the worker's /tmp is empty | 0 and 0 |
| T2 | PASS | a sandbox-db restart starts empty, with a new sandbox_admin password | password changed; 0 extra databases |
| T2-control | PASS | the worker works with the new password | — |

## Not covered by this run

- **T1b, a worker killed mid-run**: generated scripts finish in well under a second, so the kill
  rarely lands while a run executes. That a redelivered job is reported `WORKER_STOPPED` without
  executing is covered by `SandboxWorker.UnitTests` (`ExecuteRunTests`).
- **Cancelled runs (T1c)**: US6, Phase 8.
- **`--burst` (SC-006)**: not run here; it belongs with the quotas and backpressure of US4
  (Phase 6).
