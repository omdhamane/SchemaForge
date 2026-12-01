# Quickstart: SQL import

Validation guide for feature 007. Run from the repository root on Windows (PowerShell) unless noted.
Contracts: [import-sql-api.md](contracts/import-sql-api.md),
[supported-subset.md](contracts/supported-subset.md), [import-ui.md](contracts/import-ui.md).

## 1. Prerequisites

- Node 24, pnpm, `uv` (Python 3.13), Docker Desktop with the Compose stack (feature 002).
- `pnpm install`, then `uv sync` in `services/schema-engine`.

## 2. Engine: unit, round trip, fixtures, security

```powershell
cd services/schema-engine
uv run pytest tests/unit/sqlimport tests/golden/test_import_round_trip.py tests/parity/test_import_fixtures.py tests/security/test_import_limits.py
uv run ruff check . ; uv run mypy --strict src
```

Expected:

- every golden fixture (15) round-trips: equal model except IDs and layout, empty report, and
  regenerated SQL byte-identical (FR-040, FR-041, SC-001);
- every import fixture yields its expected report and summary (FR-030 – FR-036, SC-004);
- the limits refuse or stop within 1 MiB, 10,000 statements and 3 s (FR-050 – FR-053, SC-005);
- the `sqlimport` package has no database or subprocess imports (SC-007).

## 3. Contracts and gateway

```powershell
pnpm --filter contracts check
cd services/schema-engine; uv run pytest tests/contract
pnpm --filter api-gateway test
```

Expected: the OpenAPI document is valid and the generated clients are current; the engine answers
match the document; the gateway answers 413 without calling the engine and forwards the rest
unchanged.

## 4. In the stack

```powershell
docker compose up --build -d --wait
$sql = Get-Content -Raw packages/contracts/fixtures/sql/v1/valid/composite-fk.sql
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8081/api/v1/import-sql" -ContentType "text/plain; charset=utf-8" -Body $sql | ConvertTo-Json -Depth 8
```

Expected: `summary.tables = 2`, `summary.relationships = 1`, `report = []`. A 2 MB body gives
413; a script of 10,001 `;` gives 422 `SQL_REFUSED`.

## 5. Editor

```powershell
pnpm --filter web test
pnpm --filter web e2e -g "SQL import"
pnpm --filter web e2e:container -g "SQL import"
```

Manual check (signed out):

1. Open File → Import SQL….
2. Paste `packages/contracts/fixtures/sql-import/v1/unsupported/mixed.sql` and choose "Read script".
3. The report lists every skipped and changed item with its line.
4. Choose Import: the tables appear laid out, and Undo is disabled (new history).

Manual check (signed in): use the dashboard's "Import SQL" card; a new project opens, and its
revision history shows the first revision as an import.

## 6. Accessibility and CSP

- axe passes in each dialog state (in the e2e) (SC-006).
- Keyboard only: open from the palette, paste, Tab to "Read script", review, import (FR-061).
- `apps/web/tests/e2e/csp.spec.ts` and `tests/unit/security/policy.test.ts` pass unchanged
  (FR-062).

## 7. Performance

```powershell
pnpm --filter web perf -g "SQL import"
```

Expected: the 100-table / 1,000-column script through the gateway in under 2 s p95 on the
reference laptop (SC-003). The engine time is logged as `durationMs`.
