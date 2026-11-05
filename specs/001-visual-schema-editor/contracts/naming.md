# Contract: Derived names and identifier rules (FR-033, FR-036, SF-V004, SF-V005)

Shared by the TypeScript editor (this feature) and the Python schema engine (feature 003). Both
MUST derive **identical** names for every case in `packages/contracts/fixtures/naming/`.

- **Normative artifacts** (created during implementation):
  - `packages/contracts/naming/postgresql-17-reserved-keywords.json`: a sorted array of lowercase
    keywords, taken from PostgreSQL 17 documentation Appendix C, categories "reserved" and
    "reserved (can be function or type)". Source URL and retrieval date are recorded in the file's
    sibling `README.md`. The list changes only with a contract version bump.
  - `packages/contracts/fixtures/naming/*.json`: each case is `{ "model": <canonical file>,
    "expected": { "<elementId>": "<derived name>", … } }`.
- Derived names are **never written** to the model file (`name` stays `null`).
- Feature 003 MUST emit these names explicitly in DDL (`CONSTRAINT <name>`, `CREATE INDEX <name>`),
  so the database never falls back to PostgreSQL's own naming. That is why exact parity with
  PostgreSQL's internal algorithm is not required.

## Case-insensitive comparison (all rules)

Wherever this project compares names "case-insensitively" (V001, V005, V010, keyword checks,
collision checks below), it compares the **Unicode default lowercase** forms: JavaScript
`s.toLowerCase()` and Python `s.lower()`, with no locale and no trimming. A semantic fixture covers
non-ASCII names.

## Default-name algorithm

**Input**: the model. **Output**: a name for every PK, UQ, IDX, and FK whose `name` is `null`.

1. **Parts** (names exactly as entered, columns in the element's defined order):

   | Kind | Parts | Label |
   |---|---|---|
   | PK | `[table]` | `pkey` |
   | UQ | `[table, col1, col2, …]` | `key` |
   | IDX | `[table, col1, col2, …]` | `idx` |
   | FK | `[childTable, childCol1, childCol2, …]` | `fkey` |

2. **Base**: `prefix = parts.join("_")`; `candidate = prefix + "_" + label`.
3. **Truncation**: if the UTF-8 byte length of `candidate` exceeds 63, shorten `prefix` from the
   end, one whole Unicode code point at a time, until `prefix + "_" + label` fits in 63 bytes.
4. **Used set**: start with the lowercase forms of all **explicit** (non-null) PK, UQ, IDX, and FK
   names in the model.
5. **Processing order**: unnamed elements in ascending order of their full ID string (code-unit
   order, e.g. `fk_…` < `idx_…` < `pk_…` < `uq_…`).
6. **Collision**: if `lower(candidate)` is in the used set, try `prefix + "_" + label + n` for
   n = 1, 2, 3, …, applying the truncation in step 3 to `prefix` each time so the whole name fits
   in 63 bytes. Take the first free value.
7. Add `lower(chosen)` to the used set and continue.

## Worked examples (each becomes a fixture)

| Situation | Derived name |
|---|---|
| Unnamed PK on `customer` | `customer_pkey` |
| Unnamed UQ on `order_item(order_id, line_no)` | `order_item_order_id_line_no_key` |
| Unnamed index on `order(customer_id, created_at)` | `order_customer_id_created_at_idx` |
| Unnamed FK `order(customer_id) → customer` | `order_customer_id_fkey` |
| Unnamed PK on `customer`, and a UQ explicitly named `Customer_PKEY` | `customer_pkey1` |
| Unnamed PK on a table whose name is 60 × `a` | 58 × `a` + `_pkey` (63 bytes) |
| Two unnamed indexes on `t(a)` | lower ID → `t_a_idx`; higher ID → `t_a_idx1` (and SF-V051 warns on the duplicate) |

## Identifier rules used by SF-V004

A name gets a warning when it fails `^[a-z_][a-z0-9_$]*$`, or when its lowercase form is in
`postgresql-17-reserved-keywords.json`. Derived names are checked too. They can trigger V004 only
when a table or column name already does, so V004 is reported on the explicitly named element only.
