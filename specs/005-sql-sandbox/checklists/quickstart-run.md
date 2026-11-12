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

---

# Quickstart run: §2 – §8 after Phases 6 – 9 (T081, T086)

**Date**: 2026-11-12 · same machine and stack, test limits raised in the process environment only.
Results as they happened, failures included.

## §2 – §3 Static checks and the stack

Recorded from `tools\verify.cmd full` (§8 below).

## §4 Containment, with cancel and the stored-output scan

`node infra/compose/verify-sandbox.mjs`: P1 – P11, N1 – N4, T0, T1a, T1, T2 PASS as before, plus:

| # | Outcome | Detail |
| --- | --- | --- |
| T1b | INFO | the run finished before the kill landed (as before) |
| T1c | PASS | a run cancelled while queued (worker stopped) is cancelled at once; the restarted worker heard the cancel from its durable control queue and skipped the job |
| S1 | PASS | 214 stored logs and results scanned: 0 addresses, internal names, ports, paths, roles or credentials (SC-007) |

## §5 Journeys

`e2e:container`, sandbox specs: US1 (3), US2, US4 + US6 (worker stopped: "Queued — position N", the
second run refused, cancel from History), US5 (three revisions newest first, an older one opened),
each with axe on every state. First attempt: 5 of 6 passed; the first US1 journey timed out on its
sign-up page (5 s) right after the stack was rebuilt. It passed in the full run (§8).

`verify-isolation.mjs`: all five sandbox operations for B against A's project and run answer exactly
like unknown IDs (cancel: see §8).

## §6 Manual walk-through

Not done by hand: the in-app browser couldn't attach to the running stack on this machine. Each step
is covered by an automated journey or component test instead:

| Step | Covered by |
| --- | --- |
| 1 – 2 two related tables, Queued → Succeeded, Result, Script, Copy | e2e US1 "two related tables…" (script equals Generate SQL's); component test "shows the script… and copies it" |
| 3 a revision with an error is refused, nothing queued | e2e US1 "a revision with errors is refused…"; `QuotaTests`/`SandboxApiTests` (nothing published) |
| 4 unsaved changes → "Save and run" | e2e US1 "with unsaved changes…" |
| 5 a second run at once is refused | e2e US4 + US6 |
| 6 History newest first | e2e US5 |
| 7 keyboard only: tabs, copy, Escape | component tests "moves between tabs with the arrow keys", "returns focus to the opener on Escape" |

## §7 Performance

| Check | Result | Budget |
| --- | --- | --- |
| SC-001 perf model (100 tables, 1,000 columns), request to shown result, 5 runs | 2,868 · 1,865 · 1,804 · 1,829 · 1,827 ms; **median 1,829 ms** | < 15 s |
| SC-006 burst: 200 run requests from 20 users in 10 s | queue max **19**; 77 accepted, 123 refused (`RUN_QUOTA`); slowest refusal **110 ms** | queue ≤ 50; refusals < 1 s |
| SC-006 the rest of the application during the burst (p95) | sign-in **890 ms**, save **57 ms**, generate-sql of the perf model **477 ms** | 2 s, 2 s, 1 s |

The first `--burst` run failed B2 (slowest refusal 5,049 ms) and B3 (sign-in 5,053 ms, generate
4,797 ms). Profiling the burst on its own showed refusals at p95 19 ms. The cause was the suite: its
queue watcher called `rabbitmqctl` through a blocking `spawnSync`, freezing the Node event loop for
about 5 s at a time, so every request in flight looked 5 s slower. The watcher is asynchronous now;
the second run passed.

## §8 Full verification

`tools\verify.cmd full`: all 32 steps PASS. These include format, lint, types, contracts, unit, the
engine, the four .NET solutions with coverage, build, browser e2e (116 passed, 14 skipped),
verify-stack, verify-isolation, verify-sandbox, container e2e (102 passed), the new stored-output
scan (S1: 1,299 stored values, 0 findings) and the default-limits check.

In that run, verify-isolation still reported the cancel operation as DEFERRED (the stack answered
404 `RUN_NOT_FOUND`, as required). That leftover from Phase 5 was then turned into a real check, and
the isolation suite rerun on its own against the stack: all five sandbox operations PASS.
