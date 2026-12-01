# Contract: `POST /api/v1/import-sql`

The normative definition goes into `packages/contracts/openapi/schema-engine.v1.yaml` (version
1.0.0 → 1.1.0, additive). This file summarises it for review. Served by the API gateway on the
published port; the schema engine serves the same path on the internal network and requires the
service credential (feature 003 FR-044). SQL is never executed.

## Request

```http
POST /api/v1/import-sql
Content-Type: text/plain; charset=utf-8
X-Request-ID: <optional correlation ID>

<the PostgreSQL script, at most 1,048,576 bytes>
```

## Responses

| Status | Body | When |
| --- | --- | --- |
| 200 | `ImportResult` `{ document, summary, report }` | the script was read (the report may contain `error` items) |
| 413 | `Error` `REQUEST_TOO_LARGE` | body over 1,048,576 bytes (gateway, before forwarding; engine, as a second check) |
| 415 | `Error` `UNSUPPORTED_MEDIA_TYPE` | content type is not `text/plain` |
| 422 | `Error` `SQL_REFUSED` | not UTF-8, contains NUL, not well-formed Unicode, or more than 10,000 statements; `message` names the reason and the limit |
| 429 | `Error` `RATE_LIMITED` | gateway rate limit (shared with validate and generate-sql) |
| 503 | `Error` `ENGINE_UNAVAILABLE` | gateway can't reach the engine |
| 504 | `Error` `IMPORT_TIMEOUT` (engine) or `ENGINE_TIMEOUT` (gateway) | the 3-second parse limit, or the gateway's 5-second engine timeout |
| 500 | `Error` `INTERNAL_ERROR` | unexpected; never contains script text |

All errors use the standard envelope `{ code, message, path?, correlationId }` (Constitution
III.6). `X-Request-ID` is echoed on every response.

## Schemas (summary)

```yaml
ImportResult:
  type: object
  additionalProperties: false
  required: [document, summary, report]
  properties:
    document: { $ref: canonical-schema v1 document }
    summary: { $ref: "#/components/schemas/ImportSummary" }
    report:
      type: array
      maxItems: 20000
      items: { $ref: "#/components/schemas/ImportReportItem" }

ImportSummary:
  type: object
  additionalProperties: false
  required: [tables, columns, primaryKeys, uniqueConstraints, indexes, relationships,
             statements, skipped, changed, errors]
  properties: { each: { type: integer, minimum: 0 } }

ImportReportItem:
  type: object
  additionalProperties: false
  required: [code, severity, line, message]
  properties:
    code: { type: string, pattern: "^SF-I0(0[1-9]|1[0-4])$" }
    severity: { enum: [skipped, changed, error] }
    line: { type: integer, minimum: 1 }
    column: { type: integer, minimum: 1 }
    element: { type: string, maxLength: 300 }
    message: { type: string, maxLength: 300 }
```

## Gateway behaviour

- The route is added to the engine routes (`services/api-gateway/src/server.ts`, `API_ROUTES`)
  with a route body limit of 1,048,576 bytes and a `text/plain` content-type parser that keeps the
  raw bytes.
- It forwards the body unchanged with the service credential and the correlation ID, applies the
  shared rate limit and the 5-second engine timeout, and contains no parsing or validation
  (Constitution II.4; feature 003 FR-042).

## Contract tests

- **Engine** (`openapi-core`): 200 for every golden fixture and every import fixture; 413, 415,
  422 (each reason) and 504 (deadline, with a test hook that lowers the limit) against the
  document.
- **Gateway** (Vitest): the route forwards unchanged and sets the credential; 413 is answered
  without contacting the engine; 415, 429, 503 and 504 come from the gateway with the envelope.
- **Generated clients** are regenerated and checked in CI (Constitution III.4).
