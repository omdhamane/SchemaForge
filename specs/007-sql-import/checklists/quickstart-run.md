# Quickstart run: SQL import

**Feature**: [spec.md](../spec.md) · **Guide**: [quickstart.md](../quickstart.md) · **Task**: T044

Run on 2026-12-01, branch `007-sql-import`, Windows 11. Verification was limited to the commands
below; `tools\verify.cmd full`, the stack suites and perf were excluded, so T044 stays open until CI
(or a full local run) has covered them.

| Step | Command | Result |
| --- | --- | --- |
| Formatting | `pnpm format:check` | Pass |
| Lint | `pnpm lint` | Pass |
| Web unit and component tests | `pnpm --filter web test` | Pass: 74 files, 956 tests |
| Engine tests (incl. golden round trip, import fixtures, security, fuzz) | `uv run --directory services/schema-engine pytest -q` | Pass |
| New import e2e, local (Chromium, Firefox) | `ui-sql-import*.spec.ts`, `ui-us6-a11y.spec.ts` | Pass: 26 runs (the `@stack` cases excluded) |
| Gateway tests (route added) | `pnpm --filter api-gateway test` | Pass: 130 tests |
| Contracts | `pnpm --filter contracts check` | Generated code up to date |
| `@stack` e2e (`ui-sql-import-stack.spec.ts`, `ui-sql-import-limits.spec.ts` @stack case) | `pnpm --filter web e2e:container` | Not run: the web image can't be rebuilt behind this network's TLS proxy |
| Perf (`sql-import.perf.spec.ts`) | `pnpm --filter web perf` | Not run (excluded) |
| Full verification | `tools\verify.cmd full` | Not run (excluded) |
