# Contract: stored rows in sandbox results

Additive to `packages/contracts/asyncapi/schemas/run-result.json` (RunFinished) and
`openapi/sandbox.v1.yaml` (`RunResult`): each table gains an optional `rows` object.

```json
{
  "schema": "public",
  "name": "customer",
  "columns": [ … ], "constraints": [ … ], "indexes": [ … ],
  "rows": {
    "columns": ["id", "name"],
    "values": [["1", "O'Brien"], ["2", null]],
    "total": 2
  }
}
```

- The worker reads `rows` only after a successful run, as the run role, from each table it
  created: `SELECT <each column>::text FROM <table> ORDER BY ctid LIMIT 100`, plus `count(*)`.
- Values are text or `null`; a value longer than 200 characters is cut to 200 and ends with `…`.
- `values` has at most 100 rows; `total` is the table's row count.
- Tables without rows have no `rows` key, so results for models without data are unchanged.
- A failed run has no result (as today); its log entry carries the SQLSTATE, message, detail
  and line. The editor maps the line to preceding `-- Row <row ID>` (sql-inserts.md).
