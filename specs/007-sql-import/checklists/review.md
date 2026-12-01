# Review evidence: SQL import

**Feature**: [spec.md](../spec.md) · **Tasks**: [tasks.md](../tasks.md)

## SC-002: steps and time (T016)

| Flow | Steps | Time | How measured |
| --- | --- | --- | --- |
| Editor → Import SQL… → paste → Read script → Import (2 tables) | 4 | 7.4 s (Chromium), 13.6 s (Firefox) | `ui-sql-import.spec.ts`, automated on 2026-12-01, against a stubbed engine answer; includes page and dialog animations, not human typing |

The 20-table manual case of SC-002 (under 1 minute) was not timed by hand.

## SC-003: performance (T041)

| Measurement | Result | Budget |
| --- | --- | --- |
| Engine only, 1 MB realistic script (the perf model's SQL repeated), in-process | 0.59 s | — |
| Engine only, the 100-table / 1,000-column model's generated script (51 KB) | 0.05 s | — |
| Through the gateway, 1 MB, p95 of 10 (`tests/perf/sql-import.perf.spec.ts`) | Not run: perf runs were excluded from this change's verification | 2 s |

## SC-005: hostile inputs

`services/schema-engine/tests/security/test_import_limits.py`: 1 MiB of `(` (read in 2.4 s),
nested comments, a 1 MiB identifier, an unterminated dollar quote, a 100,000-column table and a
1 MiB run of quotes each finish within 3.5 s, either read or stopped by the 3-second deadline; a
health check answers within 1 s during a large import. A hypothesis fuzz test
(`tests/unit/sqlimport/test_fuzz.py`, 700 generated inputs per run) never sees anything but a
valid document or a refusal.
