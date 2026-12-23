# Implementation Plan: Import SQL reads INSERT rows

**Branch**: `014-import-inserts` | **Date**: 2026-12-23 | **Spec**: [spec.md](./spec.md)

## Summary

The engine's two parsers read `INSERT … VALUES` with a shared module (`sqlimport/inserts.py`) and
return the rows as `inserts` in the import result; nothing is resolved or executed there. The
editor matches the rows to the imported model (or the open schema), runs its existing data checks,
adds report items with the INSERT lines, and shows per-table counts in the review.

## Technical Context

- Engine: Python 3.13, FastAPI; `sqlimport` (lexer, statements, parser, tsql, build, report).
- Contract: `packages/contracts/openapi/schema-engine.v1.yaml` (ImportResult, ImportSummary).
- Web: React 19, zustand; `app/sqlImport` (requestImport, store), `components/dialogs/ImportSqlDialog`,
  `components/sqlImport/ImportReport`; data checks `domain/validation/rules/data.ts`; commands
  `domain/commands/dataCommands.ts`.

## Design

1. **Engine** – `read_insert` (shared): `[INTO] name [(cols)] VALUES (row)[, (row)]`; literal values
   only; `InsertSkipped(reason)` for unread forms → SF-I001 with the reason. Both parsers call it
   with their own name readers (PostgreSQL folds unquoted names and accepts `public.`; SQL Server
   keeps case, accepts `dbo.`, brackets, `N'…'`). `import_sql` splits inserts off the DDL, caps
   rows per table name (`RowCap`, SF-I016) and returns `inserts` and `summary.rows`.
2. **Contract** – ImportResult gains required `inserts` (ImportInsert: table, line, column,
   columns|null, rows[{line, values[string|null|{default:true}]}]); ImportSummary gains `rows`.
   The web client accepts responses without them (older engines).
3. **Web** – `app/sqlImport/rows.ts`: `placeRows(target, inserts, readAs, ids)` → model with rows
   appended, `counts` per table, report items SF-I017 (not placed) and SF-I018 (data check, via
   `DATA_RULES` on the new rows' IDs, with their lines). The store picks the target: the imported
   model when it has tables, else the open schema (`deps.openSchema()`), else none (all INSERTs
   reported). Confirm: new model/project as before (rows included) or, in rows mode,
   `deps.addRows(rowsByTable)` → one `data.importSqlRows` command (append).
4. **Review** – a "Rows" list (table name and count) under the summary; the confirm button reads
   "Add rows" in rows mode; the announcement adds the row count.

## Constitution Check

- IV.3: the engine never executes SQL; values stay text until the user saves them in the model.
- III (contracts first): contract updated and contract tests pinned.
- V (accessibility): no new interactive widgets except the existing confirm button's label; the
  counts are a plain list.

## Analysis (2026-12-23)

- HIGH (fixed): FR-009 said rows failing checks are "not imported" in a draft, contradicting the
  clarification (imported and listed); FR-009 now says they are imported.
- HIGH (fixed): SC-003 needed a place for unplaced rows; FR-008 now requires SF-I017 items for
  every row not imported (unknown table/column, value count, cap).
- MEDIUM (kept): the import e2e specs stub the engine, so the engine/editor pairing is covered by
  the engine's shop test and the editor's unit test with the same counts.
