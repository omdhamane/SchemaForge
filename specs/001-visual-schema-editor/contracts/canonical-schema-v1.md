# Contract: `canonical-schema.v1` file format

- **Authoritative artifact** (created during implementation):
  `packages/contracts/canonical-schema/v1/canonical-schema.v1.json` — JSON Schema draft 2020-12,
  `$id: "https://schemaforge.dev/contracts/canonical-schema/v1"`.
- This document is the normative summary used for planning. If the two disagree, the JSON Schema
  wins and this document is corrected.
- **Consumers**: `apps/web` (this feature), `services/schema-engine` (feature 003).
- **Versioning**: `formatVersion` is an integer. Additive optional fields → same version.
  Any breaking change → `canonical-schema.v2` in a new directory, with a migration (Constitution III.1
  spirit applied to files).

## Structural rules (enforced by JSON Schema / Ajv)

1. Root: object with exactly `formatVersion` (const `1`), `dialect` (const `"postgresql"`),
   `schema`, `layout`. `additionalProperties: false` everywhere.
2. IDs match `^(tbl|col|pk|uq|idx|fk)_[0-9A-HJKMNP-TV-Z]{26}$` with the prefix matching the kind.
3. `dataType` ∈ `smallint, integer, bigint, numeric, decimal, real, double precision, boolean,
   char, varchar, text, date, time, timestamp, timestamptz, interval, uuid, json, jsonb, bytea`.
4. `length`, `precision`, `scale` are `integer | null` within bounds (length 1–10485760,
   precision 1–1000, scale 0–1000). Whether they *apply* to the type is semantic (V020–V022), so
   WIP files still open.
5. `columnIds`, `childColumnIds`, `parentColumnIds`: arrays of column IDs, `minItems: 1`.
6. `onDelete`, `onUpdate` ∈ `NO ACTION, RESTRICT, CASCADE, SET NULL, SET DEFAULT`.
7. `name` for tables/columns: string, `maxLength: 200` (empty allowed structurally; flagged
   semantically). Constraint/index/FK `name`: `string | null`, also `maxLength: 200`.
8. `default`: `string | null`, `maxLength: 1000`.
9. Layout: `tables` is an object whose property names match the table-ID pattern and whose values
   are `{ x: integer, y: integer }`; `viewport` is `{ x: integer, y: integer, zoomPercent: integer 10–400 }`. Every number in the
   file is an integer.
10. File size limit (10 MB) is enforced by the editor before parsing, not by the schema.
11. Every string MUST be well-formed Unicode. A JSON escape for an unpaired surrogate (e.g.
    `"\ud800"`) makes the file **refused**. JSON Schema cannot express this rule, so every reader
    checks it after parsing and before structural validation. Without it, JavaScript would
    round-trip the escape while Python could not write the file at all.

**Not structural** (deliberately semantic, so WIP files open): referential integrity of IDs,
uniqueness of names and IDs, type/length applicability, FK compatibility. See
[validation-rules.md](validation-rules.md). Dangling ID references are semantic errors (V090).

## Minimal valid example

```json
{
  "dialect": "postgresql",
  "formatVersion": 1,
  "layout": {
    "tables": {
      "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E": { "x": 96, "y": 64 }
    },
    "viewport": { "x": 0, "y": 0, "zoomPercent": 100 }
  },
  "schema": {
    "foreignKeys": [],
    "tables": [
      {
        "columns": [
          {
            "dataType": "bigint",
            "default": null,
            "id": "col_01JC8Q4Z6N7Y5V3K2M1H0G9F8F",
            "identity": true,
            "length": null,
            "name": "id",
            "nullable": false,
            "precision": null,
            "scale": null
          }
        ],
        "id": "tbl_01JC8Q4Z6N7Y5V3K2M1H0G9F8E",
        "indexes": [],
        "name": "customer",
        "primaryKey": {
          "columnIds": ["col_01JC8Q4Z6N7Y5V3K2M1H0G9F8F"],
          "id": "pk_01JC8Q4Z6N7Y5V3K2M1H0G9F8G",
          "name": null
        },
        "uniqueConstraints": []
      }
    ]
  }
}
```

(Shown with sorted keys; the exact byte layout, e.g. inline arrays, is defined in
[serialization.md](serialization.md) — the real file puts each array element on its own line.)

## Fixture contract

Directory `packages/contracts/fixtures/canonical-schema/v1/`:

| Folder | Expectation for every engine (TS now, Python in 003) |
|---|---|
| `valid/` | Passes structural validation; semantic engine reports **zero** issues; re-serializing yields the identical bytes |
| `invalid-structure/` | Fails structural validation (file refused) |
| `semantic/NAME.json` + `NAME.expected.json` | Passes structural validation; semantic engine reports exactly the issues in `expected` (`[{ "code", "targetId" }]`, order-insensitive) |
| `refused/` | Structurally valid per the JSON Schema, but MUST be refused by every reader (rules 10–11), e.g. `lone-surrogate.json` |
| `perf/` | Valid; used for performance measurements only |
| `../../naming/` (`fixtures/naming/*.json`) | Each case gives a model and the expected derived name for every unnamed PK/UQ/IDX/FK; both engines must match exactly (see [naming.md](naming.md)) |

Minimum fixture set: every rule in validation-rules.md has ≥ 1 semantic fixture; every
structural rule above has ≥ 1 invalid-structure fixture; valid fixtures cover composite PK,
composite FK, self-reference, junction table, unique index, every data type, every FK action.
