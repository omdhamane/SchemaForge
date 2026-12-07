# Contract: data checks (SF-V100 – SF-V108)

Run by the editor (`apps/web/src/domain/validation/rules/data.ts`) and the schema engine
(`services/schema-engine/src/schema_engine/validation/rules/data.py`). Parity: every fixture in
`packages/contracts/fixtures/canonical-schema/v1/semantic/data-*.json` yields exactly the
`{ code, targetId, columnId }` set in its `.expected.json` on both sides. All are errors.

Issue shape: `targetKind: "row"`, `targetId`: the row ID, `columnId`: the column for a cell
issue, else `null`; `tableId`: the row's table. Rows of a table missing from the schema use that
table ID.

| Code | Target | When |
| --- | --- | --- |
| `SF-V100` | cell | NULL, or not set with no default and no identity, in a NOT NULL column |
| `SF-V101` | cell | value outside the type's grammar (§1), out of range, or containing U+0000 |
| `SF-V102` | cell | char/varchar longer than its length in code points (`char` without length = 1) |
| `SF-V103` | cell | numeric/decimal with more integer digits than `precision − scale` or more fraction digits than `scale` |
| `SF-V104` | row | primary-key values equal (§2) to an earlier row's; reported on the later row |
| `SF-V105` | row | values of a unique constraint or unique index equal to an earlier row's (any NULL: never equal) |
| `SF-V106` | row | foreign-key values (all non-NULL) with no parent row of equal values in the referenced columns |
| `SF-V107` | row | the row is in a cycle of foreign-key references to other rows (a row referencing itself is fine) |
| `SF-V108` | row / cell | rows for a table, or a value for a column, that doesn't exist |

Rules skip cells that already have `SF-V101`/`SF-V108` for key comparisons (`SF-V104` – `SF-V107`
compare only valid values). Foreign keys or keys the schema rules flag as broken (`SF-V090`) are
skipped.

## 1. Accepted values per type

Values are strings. Surrounding spaces are not trimmed (except where stated).

| Type | Grammar |
| --- | --- |
| smallint / integer / bigint | `[+-]?[0-9]+`, within −32768…32767 / −2147483648…2147483647 / −9223372036854775808…9223372036854775807 |
| numeric / decimal | `[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)` or `NaN` (any case); precision/scale per `SF-V103` |
| real / double precision | `[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?`, `NaN`, `Infinity`, `-Infinity` (any case); finite values within the type's range, a non-zero value not below the smallest normal (real 1.175494e-38, double 2.2250738585072014e-308) |
| boolean | `true` or `false` (any case) |
| char / varchar / text | any text without U+0000; length per `SF-V102` |
| date | `YYYY-MM-DD`, year 0001–9999, a real calendar day |
| time | `HH:MM`, `HH:MM:SS` or `HH:MM:SS.f` (1–6 digits), 00:00 – 23:59:59.999999, or `24:00[:00]` |
| timestamp | a date, `T` or one space, a time |
| timestamptz | a timestamp followed by `Z` or `±HH`, `±HH:MM` (offset up to 15:59) |
| interval | ISO 8601 `[-]P[nY][nM][nW][nD][T[nH][nM][n[.n]S]]`, at least one part |
| uuid | 8-4-4-4-12 hexadecimal digits (any case) |
| json / jsonb | strict JSON (RFC 8259; no NaN or Infinity) |
| bytea | `\x` followed by an even number of hexadecimal digits |

## 2. Equality for keys

| Type | Equal when |
| --- | --- |
| integers | same integer value |
| numeric / decimal | same decimal value (`1.0` = `1`; `NaN` = `NaN`) |
| real / double | same number (`NaN` = `NaN`; `-0` = `0`) |
| boolean | same value, any case |
| char | same text after removing trailing spaces |
| varchar / text, json, jsonb | same text |
| uuid, bytea | same text in lowercase |
| date, time | same normalized value (`10:00` = `10:00:00`) |
| timestamp | same date and time (`T` = space, seconds normalized) |
| timestamptz | same instant (offsets applied) |
| interval | same total, with months as 30 days and days as 24 hours |

## 3. Messages (not part of parity)

`Can't be NULL.` · `Not a valid <type>.` · `Longer than <n> characters.` · `Doesn't fit
numeric(<p>, <s>).` · `Same primary key as row <n>.` · `Same <constraint> as row <n>.` · `No row in
<parent> has <columns> = <values>.` · `Rows reference each other in a cycle (rows <list>).` · `No
column <id> in this table.` / `No table <id> in the schema.`
