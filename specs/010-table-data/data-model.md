# Data model: table data

## Canonical model (format version 1, additive)

```json
{
  "formatVersion": 1, "dialect": "postgresql", "schema": { … }, "layout": { … },
  "data": {
    "tables": {
      "tbl_…": {
        "rows": [
          { "id": "row_01…", "values": { "col_…": "42", "col_…": null } }
        ]
      }
    }
  }
}
```

| Element | Rule |
| --- | --- |
| `data` | optional; written only when at least one table has rows |
| `data.tables` | object, keys `TableId`; tables without rows are left out |
| `rows` | array, 1 – 1,000 items, in display and insertion order |
| `Row.id` | `row_` + ULID, unique in the model |
| `Row.values` | object, keys `ColumnId`; value: string (≤ 10,000 characters) or `null`; absent key = not set |

Serialization (editor and engine): like every object in the canonical file, `data.tables` and
`values` keys are sorted (UTF-16 code units); rows keep their order. Files are stable.

## Issue (validation, additive)

| Field | Change |
| --- | --- |
| `targetKind` | + `row` |
| `columnId` | optional `string \| null`: the cell's column for data issues |

## Sandbox stored rows

See [contracts/sandbox-rows.md](contracts/sandbox-rows.md).

## Editor state

- Grid store: open table ID, active cell (row index, column index), editing (draft text), the
  last paste message. The rows themselves live only in the model.
