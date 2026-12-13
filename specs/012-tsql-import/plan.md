# Implementation Plan: Import SQL Server (T-SQL) scripts

**Branch**: `012-tsql-import` | **Date**: 2026-12-13 | **Spec**: [spec.md](spec.md)

## Summary

A second front end in the schema engine's SQL import: a T-SQL lexer mode (bracket identifiers),
a batch splitter (`GO`, procedure bodies), and a T-SQL parser that produces the feature 007 AST
(`CreateTable`, `AlterTable`, `CreateIndex`), with T-SQL types and defaults translated to their
PostgreSQL forms before the shared builder runs. The builder matches names without regard to case
for T-SQL. The request gets a `dialect` query parameter and the response a `dialect` field; the
gateway forwards the parameter from an allowlist; the dialog gets a "Dialect" select.

## Technical Context

Python 3.13 (engine), TypeScript 5 strict (gateway, web), no new dependency. Tests: pytest (unit,
parity over the shared fixtures, a full-model comparison for the shop fixture, limits/hostile
inputs in both dialects, contract check of the response), Vitest (request and store), Playwright
(`ui-sql-import*.spec.ts`, stubbed engine responses produced by the engine for the fixtures).

## Constitution Check

| Article | Check | Status |
| --- | --- | --- |
| I Spec-driven | spec, clarifications, plan, tasks, analyze before code | Pass |
| II Boundaries | parsing stays in the engine; the gateway only forwards an allowlisted value | Pass |
| III Contracts | additive: optional `dialect` query parameter, `dialect` in the response; shared fixtures | Pass |
| IV Security | text only, never executed; same limits and deadline; allowlisted parameter | Pass |
| V Testing | tests first for the parser; shared fixtures; hostile inputs in both dialects | Pass |
| VIII UX | labelled select, dialect line in the review, keyboard, axe | Pass |
| IX Simplicity | reuses AST, builder, report codes; one new module | Pass |

## Project Structure

```text
services/schema-engine/src/schema_engine/sqlimport/
  lexer.py        # + brackets mode: [name] → QUOTED
  tsql.py         # new: batch splitter, T-SQL parser → feature 007 AST, types, defaults
  build.py        # + case-insensitive name lookup for T-SQL; document dialect
  __init__.py     # dialect routing (auto | postgresql | sqlserver)
services/schema-engine/src/schema_engine/api/routes.py   # ?dialect=, response dialect
services/api-gateway/src/server.ts                       # forward ?dialect= (allowlist)
packages/contracts/openapi/schema-engine.v1.yaml         # parameter + response field
packages/contracts/fixtures/sql-import/v1/dialect/       # sql-server-shop.{sql,expected.json,model.json}
apps/web/src/app/sqlImport/{requestImport,store}.ts      # dialect in request, result
apps/web/src/components/dialogs/ImportSqlDialog.tsx      # Dialect select, "Read as …"
```

## Complexity Tracking

None.
