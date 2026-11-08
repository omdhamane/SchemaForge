# Contract: Canonical serialization (FR-082, FR-083)

Any engine that writes a `canonical-schema.v1` file MUST produce these exact bytes for the same
model.

## Byte rules

1. Encoding UTF-8, **no BOM**. Non-ASCII characters are written literally (not `\uXXXX`).
   Escapes only where JSON requires them (`"`, `\`, control characters) using the shortest form
   (`\n`, `\t`, … else `\u00XX` lowercase hex).
2. Object keys sorted ascending by UTF-16 code units (equals byte order for ASCII keys; all keys
   in v1 are ASCII except layout keys, which are IDs).
3. Indentation 2 spaces; `": "` after keys; `","` at line ends; every array element and object
   member on its own line. Empty arrays `[]`, empty objects `{}`.
4. Line ending `\n`; file ends with exactly one `\n`.
5. Numbers: **all numbers in v1 are integers**, written in plain decimal (no exponent, no `.0`).
   Zoom is stored as `zoomPercent` for this reason.
6. `null` fields are always written (never omitted), so every key is present.

Reference equivalence: JavaScript `JSON.stringify(sortKeysDeep(obj), null, 2) + "\n"` and Python
`json.dumps(obj, sort_keys=True, indent=2, ensure_ascii=False) + "\n"` both satisfy rules 1–6
for v1 content, because v1 contains only integers, strings, booleans, and `null`. Golden files in
`packages/contracts/fixtures/canonical-schema/v1/valid/` are the arbiter.

## Element order rules

| Array | Order |
|---|---|
| `schema.tables` | by `id` ascending |
| `schema.foreignKeys` | by `id` ascending |
| `table.columns` | user order (semantic) |
| `table.uniqueConstraints`, `table.indexes` | by `id` ascending |
| `primaryKey.columnIds`, `uniqueConstraints[].columnIds`, `indexes[].columnIds`, FK column lists | defined order (semantic) |
| `layout.tables` | object; keys sorted by rule 2 |

## Normalization before writing

- Table positions are already integer multiples of 16 (snapped when a move ends — see
  data-model.md); the serializer **asserts** this instead of rounding, so what is shown is what is
  saved. Viewport `x`, `y` are rounded to integers; `zoomPercent` is an integer 10–400.
- Layout entries for non-existent tables removed.
- Generated default names are **not** written (`name` stays `null`).
- No other normalization: names, defaults, and WIP-invalid values are written as entered.

## Round-trip guarantee

`serialize(parse(serialize(m))) === serialize(m)` for every model `m` (property-tested with
randomly generated models plus all fixtures).
