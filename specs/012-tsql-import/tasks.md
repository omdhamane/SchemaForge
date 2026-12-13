# Tasks: Import SQL Server (T-SQL) scripts

**Input**: spec.md, plan.md. Tests first for the engine modules (Constitution V.1).

## Phase 1: Foundational (engine)

- [X] T001 Unit tests, then the lexer's brackets mode (`[a b]`, `[a]]b]`, unterminated → ERROR)
  in `sqlimport/lexer.py`; tests in `tests/unit/sqlimport/test_tsql.py`.
- [X] T002 Unit tests, then `sqlimport/tsql.py` batch splitter: `GO` / `GO n` lines, `;`, a
  procedure/function/trigger/view batch kept whole (FR-002).
- [X] T003 Unit tests, then the T-SQL type and default translation (FR-008, FR-009) in `tsql.py`.
- [X] T004 Unit tests, then the T-SQL parser in `tsql.py`: CREATE TABLE, ALTER TABLE (WITH
  CHECK/NOCHECK, ADD CONSTRAINT PK/UNIQUE/FK/DEFAULT FOR, CHECK CONSTRAINT), CREATE INDEX, skipped
  statements and clauses with lines (FR-003 – FR-007, FR-010).
- [X] T005 Case-insensitive lookup in `build.py` for T-SQL; dialect routing in `__init__.py`
  (auto | postgresql | sqlserver; SF-I015 kept for postgresql) (FR-011).

## Phase 2: US1 the fixture (P1)

- [X] T006 [US1] `fixtures/sql-import/v1/dialect/sql-server-shop.sql` (SSMS style) with
  `.expected.json` and `.model.json`; the parity test compares the model with IDs normalized;
  update `sql-server.expected.json` (now read as SQL Server) (FR-014, SC-001, SC-002).
- [X] T007 [US1] Limits: the hostile inputs and a 1 MB T-SQL script within 3 s (SC-003).

## Phase 3: US2 dialect choice (P1)

- [X] T008 [US2] API: `?dialect=` in `api/routes.py`, `dialect` in the response; OpenAPI and the
  generated web types; gateway allowlist in `server.ts` with a test (FR-011, FR-012).
- [X] T009 [US2] Web: `requestImport(sql, dialect)`, store `dialect` and `readAs`, dialog select and
  "Read as …" line; unit tests (FR-013).
- [X] T010 [US2] E2E `ui-sql-import.spec.ts`: auto-detected T-SQL imports; PostgreSQL chosen keeps
  SF-I015; the request carries the dialect; axe; label renamed in the other import specs.

## Phase 4: Polish

- [X] T011 README (engine import subset), fixture README; run format, lint, typecheck, web unit
  tests, engine pytest, the import e2e specs.

## As built (2026-12-13)

- **No new report codes**: `SF-I001`, `SF-I002`, `SF-I003`, `SF-I005`, `SF-I008`, `SF-I010` and
  `SF-I014` cover every SQL Server case; `SF-I015` remains for PostgreSQL chosen on a T-SQL script.
- **Statements without `;`** are split where a new statement starts (`CREATE`, `SET`, `USE`,
  `ALTER TABLE`, `INSERT`, `GRANT`, …), never inside parentheses, never at `ON DELETE SET NULL`,
  `ALTER COLUMN` or `DROP CONSTRAINT`.
- **Shop fixture** (`dialect/sql-server-shop.sql`): 5 tables, 37 columns, 5 primary keys, 1 unique
  constraint, 2 indexes, 5 relationships, 37 skipped and 3 changed items, 0 errors; the model
  validates with 2 naming warnings (`Order` is reserved, `Order Line` needs quoting).
- **Gateway test** (`services/api-gateway/tests/importSql.test.ts`) added but not run here (not in
  the requested checks); CI runs it.
