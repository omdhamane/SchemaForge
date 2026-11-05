# Data Model: Visual Database Modeling Editor (MVP 1)

Normative file format: [contracts/canonical-schema-v1.md](contracts/canonical-schema-v1.md).
Rule catalog: [contracts/validation-rules.md](contracts/validation-rules.md).
This document describes entities, relationships, invariants, and derived data.

## Identifiers

| Kind | Prefix | Example |
|---|---|---|
| Table | `tbl_` | `tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E` |
| Column | `col_` | `col_01JC8Q50…` |
| Primary key | `pk_` | `pk_01JC8Q51…` |
| Unique constraint | `uq_` | `uq_01JC8Q52…` |
| Index | `idx_` | `idx_01JC8Q53…` |
| Foreign key | `fk_` | `fk_01JC8Q54…` |

Pattern: `^(tbl|col|pk|uq|idx|fk)_[0-9A-HJKMNP-TV-Z]{26}$`. IDs are assigned on creation, never
change, never reused (FR-004). All cross-references use IDs (FR-045).

## Entities

### Model (file root)

| Field | Type | Notes |
|---|---|---|
| `formatVersion` | integer, const `1` | Unsupported values refused on open (FR-084) |
| `dialect` | const `"postgresql"` | MVP 1 only |
| `schema` | Schema | Meaning; independent of layout (FR-063) |
| `layout` | Layout | Positions/view only |

### Schema

| Field | Type | Notes |
|---|---|---|
| `tables` | Table[] | Sorted by `id` in the file |
| `foreignKeys` | ForeignKey[] | Sorted by `id`; model-level because they span two tables |

### Table

| Field | Type | Rules |
|---|---|---|
| `id` | TableId | |
| `name` | string (0–200 chars in schema; semantic limit 63 bytes) | Unique case-insensitive (V001); identifier rules (V002–V004) |
| `columns` | Column[] | **User order preserved** (semantic) |
| `primaryKey` | PrimaryKey \| null | At most one (FR-030) |
| `uniqueConstraints` | UniqueConstraint[] | Sorted by `id` |
| `indexes` | Index[] | Sorted by `id` |

### Column

| Field | Type | Rules |
|---|---|---|
| `id` | ColumnId | |
| `name` | string | Unique within table, case-insensitive (V010) |
| `dataType` | enum (20 types, see contract) | |
| `length` | integer ≥ 1 \| null | Only `char`, `varchar` (V020) |
| `precision` | integer 1–1000 \| null | Only `numeric`, `decimal` (V021) |
| `scale` | integer 0–precision \| null | Requires precision; ≤ precision (V022) |
| `nullable` | boolean | PK columns must be `false` (V030) |
| `default` | string \| null | Stored as entered; classified, never evaluated (V040, V041) |
| `identity` | boolean | Integer types only, not nullable, no default (V031–V033) |

### PrimaryKey / UniqueConstraint / Index

| Field | PK | UQ | IDX | Rules |
|---|---|---|---|---|
| `id` | ✓ | ✓ | ✓ | |
| `name` | string \| null | string \| null | string \| null | null → deterministic default name (below); names unique model-wide across constraints + indexes, case-insensitive (V005) |
| `columnIds` | ColumnId[] ≥ 1 | ColumnId[] ≥ 1 | ColumnId[] ≥ 1 | Ordered; columns of the same table; no duplicates (V050) |
| `unique` | — | — | boolean | Index only (FR-035) |

### ForeignKey

| Field | Type | Rules |
|---|---|---|
| `id` | ForeignKeyId | |
| `name` | string \| null | Default name rule below |
| `childTableId` | TableId | |
| `childColumnIds` | ColumnId[] ≥ 1 | Ordered; belong to child table |
| `parentTableId` | TableId | May equal child (self-reference) |
| `parentColumnIds` | ColumnId[] ≥ 1 | Same length (V060); same column **set** as the parent's PK, a UQ, or a unique index (order-insensitive, as in PostgreSQL); pairing follows the given order (V061); pairwise same base type (V062) |
| `onDelete` / `onUpdate` | enum `NO ACTION`(default) `RESTRICT` `CASCADE` `SET NULL` `SET DEFAULT` | `SET NULL` needs nullable child cols (V063); `SET DEFAULT` needs defaults on all child cols (V064) |

### Layout

| Field | Type | Notes |
|---|---|---|
| `tables` | object `{ [TableId]: { x: int, y: int } }` | Keys sorted; integer multiples of 16 — snapped **when a move ends** (drag stop, keyboard step, auto-layout), so the model always holds the saved value |
| `viewport` | `{ x: int, y: int, zoomPercent: int }` | `zoomPercent` 10–400 (integer, so no float rounding differences between engines); view changes do not mark the model dirty (FR-087) |

Layout entries for missing tables are ignored on load and dropped on next save; tables without a
layout entry are auto-placed (no overlap) on load.

## Default names (FR-033, FR-036)

When a constraint, index, or FK has `name: null`, a default name is **derived** — for display now,
and for DDL in feature 003. It is never written to the file, so renaming a table updates it.
Pattern summary (PostgreSQL-style): PK `<table>_pkey`, UQ `<table>_<cols>_key`, IDX
`<table>_<cols>_idx`, FK `<childTable>_<cols>_fkey`.

The **normative algorithm** (column joining, 63-byte truncation, collision suffixes, processing
order) lives in [contracts/naming.md](contracts/naming.md) and is backed by shared fixtures, because
the Python engine must derive identical names.

## Derived (never stored)

- **Cardinality** (FR-051): `ONE_TO_ONE` if the FK's child column set equals the child table's PK
  column set or any UQ column set (set equality, order-insensitive); else `ONE_TO_MANY`.
  Unique indexes (`unique: true`) also count as covering — they enforce the same constraint.
- **Parent optionality** (FR-052): `OPTIONAL` if any child column is nullable, else `MANDATORY`.
- **Validation issues**: `{ code, severity, message, target: { kind, id }, tableId }` computed by
  the rule engine after each command; ordered by severity (error first), then `tableId`, then code,
  then `target.id`.
- **Dirty state**: model revision counter vs. last saved revision. Viewport-only changes do not
  increment it (FR-087).

## State transitions (commands)

Every change is a named command applied to an immutable model (new revision). Cascades:
- **deleteTable** → remove its columns, PK, UQs, indexes; remove FKs where it is child or parent;
  remove its layout entry. Confirmation lists removed FKs (FR-013).
- **deleteColumn** → remove from PK/UQ/index column lists (drop constraint/index if empty);
  remove FKs that use the column on either side. Confirmation lists all affected items.
- **setPrimaryKey(columns)** → sets `nullable=false` on those columns (US-1 #4).
- **setIdentity(true)** → rejected in the UI unless integer type; clears `default` and sets
  `nullable=false`.
- **changeDataType** → keeps FKs; incompatibility surfaces as V062 (Edge Cases).
- **moveTable / autoLayout** → layout only; positions snapped to the 16 px grid as the command
  completes; schema object identity unchanged.
- **setViewport** → layout only; does not change the dirty state.
- **createForeignKey** → blocked (not just flagged) when V060/V061/V062 would fail (FR-041); later
  edits that break these leave the FK in place with an error.
