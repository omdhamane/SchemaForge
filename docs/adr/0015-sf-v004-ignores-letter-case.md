# ADR-0015: SF-V004 no longer warns on letter case alone

- **Status**: Proposed
- **Date**: 2026-12-07
- **Feature**: `specs/009-ui-tweaks` (FR-001 – FR-005; research R1)
- **Deciders**: Project owner
- **Constitution**: I.4 (deviations recorded as ADR), III.3 (shared contract fixtures)

## Context

Feature 001 defined SF-V004 as "name requires quoting (not `^[a-z_][a-z0-9_$]*$`) or is a
reserved keyword". A name such as `Customer` therefore raised a warning even though SchemaForge
always quotes it correctly in generated SQL. Users read it as noise.

## Decision

SF-V004 is reported when the name, lowercased, is a pinned reserved keyword, or when it does not
match `^[A-Za-z_][A-Za-z0-9_$]*$` (ASCII letters of either case, digits, `_`, `$`; not starting
with a digit or `$`). The "needs quoting" message becomes `… needs quoting (use letters, digits, _)`.

The quoting rule used for SQL generation (`needs_quoting`, the lowercase-only pattern) does not
change: mixed-case names are still written as quoted identifiers, and golden SQL is byte-identical.

The editor (`apps/web/src/domain/validation/rules/names.ts`) and the engine
(`services/schema-engine/src/schema_engine/validation/rules/names.py`) change together. The shared
fixtures in `packages/contracts/fixtures/canonical-schema/v1/semantic/` are updated, so both
sides' contract tests prove they agree.

## Consequences

- Fewer warnings on schemas using PascalCase or camelCase names.
- Users are no longer told that `Customer` becomes a case-sensitive identifier. This is accepted,
  because SchemaForge-generated SQL and the sandbox always quote it.
- The canonical schema format and its version are unchanged; only the expected validation output
  changes.
