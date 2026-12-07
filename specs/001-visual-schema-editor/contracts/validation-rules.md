# Contract: Semantic validation rule catalog (FR-070 – FR-073)

Issue codes are **stable and shared**: the TypeScript engine (this feature) and the Python schema
engine (feature 003) MUST report the same `{ code, targetId }` set for every fixture in
`packages/contracts/fixtures/canonical-schema/v1/semantic/`. Messages are engine-specific and not
part of the contract. Codes are never reused; retired codes are marked *retired*.

**Trimming** (used by SF-V002 and the default grammar) removes only leading and trailing ASCII
whitespace: space, `\t`, `\n`, `\r`. It is NOT JavaScript `String.prototype.trim()` or Python
`str.strip()`, because those disagree (U+FEFF, U+001C–U+001F, U+0085). Engines use an explicit
helper, for example the regex `^[ \t\n\r]+|[ \t\n\r]+$`.

Issue shape (in-memory, never saved):
`{ code: "SF-Vnnn", severity: "error" | "warning", targetKind, targetId, tableId, message }`

## Names

| Code | Sev | Target | Rule | Spec |
|---|---|---|---|---|
| SF-V001 | error | table | Table name duplicates another table name (case-insensitive) — reported on every table in the group except the lowest ID | FR-011 |
| SF-V002 | error | table/column/constraint/index/fk | Name is empty (after trim) — not applicable to `null` constraint names | Edge Cases |
| SF-V003 | error | same | Name longer than 63 UTF-8 bytes (for null names: generated name is truncated, never flagged) | Edge Cases |
| SF-V004 | warning | same | Name requires quoting for a reason other than letter case (not `^[A-Za-z_][A-Za-z0-9_$]*$`) or is a reserved keyword (case-insensitive). *Changed by feature 009 ([ADR-0015](../../../docs/adr/0015-sf-v004-ignores-letter-case.md)); before, uppercase letters also triggered it.* Keywords come from the pinned list `packages/contracts/naming/postgresql-17-reserved-keywords.json` (see [naming.md](naming.md)). Not reported on a name that already has SF-V002, SF-V003 or SF-V006 | Edge Cases |
| SF-V005 | error | constraint/index/fk | Explicit name collides (case-insensitive) with another constraint, index, or FK name model-wide, including generated names derived per [naming.md](naming.md) — reported on every element in the group except the lowest ID; blank names are excluded (they get SF-V002) (generated names never collide, because derivation avoids every explicit name) | FR-036 |
| SF-V006 | error | table/column/constraint/index/fk | Name contains a character PostgreSQL does not accept: U+0000 (NUL). PostgreSQL rejects it anywhere in SQL text, even in a quoted identifier. Not applicable to `null` constraint names. *Added by feature 003 (research R14).* | 003 FR-021, SC-009 |

## Tables and columns

| Code | Sev | Target | Rule | Spec |
|---|---|---|---|---|
| SF-V010 | error | column | Column name duplicates another column in the same table (case-insensitive) — all but lowest ID | FR-021 |
| SF-V011 | warning | table | Table has no columns | Edge Cases |
| SF-V012 | warning | table | Table has no primary key (not raised when V011 is raised) | Edge Cases |
| SF-V020 | error | column | `length` set on a type other than `char`/`varchar` | FR-022 |
| SF-V021 | error | column | `precision`/`scale` set on a type other than `numeric`/`decimal` | FR-022 |
| SF-V022 | error | column | `scale` set without `precision`, or `scale` > `precision` — only for `numeric`/`decimal` (other types get SF-V021) | Edge Cases |

## Primary key, identity, defaults

| Code | Sev | Target | Rule | Spec |
|---|---|---|---|---|
| SF-V030 | error | column | Column in the primary key is nullable | FR-031 |
| SF-V031 | error | column | Identity on a non-integer type (`smallint`, `integer`, `bigint` allowed) | FR-023 |
| SF-V032 | error | column | Identity column is nullable | FR-023 |
| SF-V033 | error | column | Identity column has a default | FR-023 |
| SF-V040 | error | column | Default is not an allowed literal or allow-listed expression, or contains U+0000 (NUL), which PostgreSQL rejects in SQL text *(NUL part added by feature 003, research R14)* | FR-024 |
| SF-V041 | error | column | Default form is allowed but incompatible with the column type | FR-024 |

**Default grammar** (case-insensitive keywords, surrounding whitespace trimmed):

| Form | Allowed column types |
|---|---|
| integer literal `-?[0-9]+` | smallint, integer, bigint, numeric, decimal, real, double precision |
| decimal literal `-?[0-9]+\.[0-9]+`, or with exponent `-?[0-9]+(\.[0-9]+)?[eE][+-]?[0-9]+` (e.g. `1.5e3`, `2E-4`, `1e5`; no leading `+`, `.5`, or `1.`) | numeric, decimal, real, double precision |
| string literal `'…'` (`''` escapes a quote; must not contain U+0000) | char, varchar, text, date, time, timestamp, timestamptz, interval, uuid, json, jsonb, bytea (content not checked) |
| `true` / `false` | boolean |
| `NULL` | any nullable column (on a NOT NULL column → V041) |
| `now()`, `current_timestamp` | date, time, timestamp, timestamptz |
| `gen_random_uuid()` | uuid |

Anything else (casts `::`, operators, other functions, unquoted words) → V040.

## Constraints and indexes

| Code | Sev | Target | Rule | Spec |
|---|---|---|---|---|
| SF-V050 | error | pk/uq/idx | Column list contains a duplicate column | FR-030/032/034 |
| SF-V051 | warning | idx | Index column list exactly equals (same order) the PK, a UQ, or another index of the same table — reported on the index with the higher ID when two indexes match | FR-037 |
## Foreign keys

| Code | Sev | Target | Rule | Spec |
|---|---|---|---|---|
| SF-V060 | error | fk | Child and parent column counts differ | FR-041 |
| SF-V061 | error | fk | Parent columns are not exactly the column **set** (order-insensitive) of the parent's PK, one of its UQ constraints, or one of its unique indexes | FR-040/041, Edge Cases |
| SF-V062 | error | fk | A child/parent column pair has different base types (`numeric` ≡ `decimal`) | FR-041/042 |
| SF-V063 | error | fk | `SET NULL` action while any child column is NOT NULL | Edge Cases |
| SF-V064 | error | fk | `SET DEFAULT` action while any child column has no default (`default` is `null`; a non-null but invalid default gets SF-V040/V041 instead) | FR-046 |

## Integrity

| Code | Sev | Target | Rule | Spec |
|---|---|---|---|---|
| SF-V090 | error | any | Reference to a non-existent ID, or a column ID of the wrong table | FR-045 |
| SF-V091 | error | any | Duplicate ID in the model — reported once per duplicated ID (`targetId` is that ID) | FR-004 |

V090/V091 cannot arise through editor commands; they protect against hand-edited or third-party
files. When V090 is raised on an element, other rules on that element are skipped.

## Data (feature 010)

Target kind `row` (`targetId` the row ID) with `columnId` for a cell. Details, the accepted value
grammar per type and the equality rules: `specs/010-table-data/contracts/data-checks.md`.

| Code | Sev | Target | Rule | Spec |
|---|---|---|---|---|
| SF-V100 | error | cell | NULL (or not set without default/identity) in a NOT NULL column | 010 FR-020 |
| SF-V101 | error | cell | Value invalid for the column's type, out of range, or containing U+0000 | 010 FR-021 |
| SF-V102 | error | cell | Text longer than the column's length | 010 FR-022 |
| SF-V103 | error | cell | Number outside the column's precision or scale | 010 FR-023 |
| SF-V104 | error | row | Primary key equal to an earlier row's | 010 FR-024 |
| SF-V105 | error | row | Unique constraint or unique index values equal to an earlier row's | 010 FR-024 |
| SF-V106 | error | row | Foreign key values with no matching parent row | 010 FR-025 |
| SF-V107 | error | row | Rows referencing each other in a cycle | 010 FR-026 |
| SF-V108 | error | row/cell | Data for a table or column that doesn't exist | 010 FR-027 |

## Severity semantics

- **error**: model is not valid for DDL generation (feature 003 will refuse it).
- **warning**: allowed but likely unintended.
- Neither blocks editing or saving (FR-073). Overall status = "Valid" iff zero errors and zero
  warnings; otherwise "N errors, M warnings".
