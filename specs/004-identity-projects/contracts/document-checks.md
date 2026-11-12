# Contract: Document checks in project-service (FR-017, FR-026; research R11)

project-service accepts and refuses a model document exactly as the editor opens a file and the
schema engine parses a request. The stages and refusal reasons are the ones in
[003 document-parsing.md](../../003-schema-engine/contracts/document-parsing.md); the first
failure wins.

| # | Stage | project-service (C#) | Result |
|---|---|---|---|
| 1 | Size | body length > 10,485,760 bytes | 413 `DOCUMENT_TOO_LARGE` |
| 2 | UTF-8 | remove one leading BOM (`EF BB BF`), then `new UTF8Encoding(false, throwOnInvalidBytes: true)` decodes the rest | `INVALID_UTF8` |
| 3 | JSON | `JsonDocument.Parse` with `JsonDocumentOptions { AllowTrailingCommas = false, CommentHandling = Disallow, MaxDepth = 256 }`; the literals `NaN` and `Infinity` are not JSON and are refused by the parser | `INVALID_JSON` |
| 4 | Unicode | every property name and string value, recursively, is well-formed UTF-16 (no lone surrogate); stage 2 can't catch this, because JSON escapes like `"\ud800"` decode to lone surrogates | `INVALID_UNICODE` |
| 5 | Envelope | the root is an object with an own `formatVersion` property | `NOT_A_MODEL` |
| 6 | Version | `formatVersion` is a JSON number equal to 1 (`1` and `1.0`); `true` is refused | `UNSUPPORTED_FORMAT_VERSION` |
| 7 | Structure | `JsonSchema.Net` (Draft 2020-12, `OutputFormat.List`) against the bundled `canonical-schema.v1.json`, after the normalization below | `SCHEMA_VIOLATION`, `path` = JSON Pointer of the first error in document order |

A document that passes is stored as the UTF-8 bytes from stage 2, without the BOM. The stored
bytes are what the editor later loads. No validation rules run (FR-027).

## Normalization before stage 7, so the result matches `JSON.parse` + Ajv

| Difference | Handling in C# |
|---|---|
| Duplicate keys: `JsonDocument` keeps all of them; `JSON.parse` keeps the last | the document is rebuilt as a `JsonNode` tree, and for a repeated key the last value wins |
| `__proto__`, `constructor`, `prototype` are dropped by the editor's reviver | dropped while rebuilding, at every level, before the schema check |
| Numbers: JavaScript reads every number as a double | every number is read with `GetDouble()`. A value that overflows the double range (`1e400`) is refused as `SCHEMA_VIOLATION` where the schema requires a finite number, exactly like the editor (fixture `invalid-structure/huge-number.json`). A 20-digit integer becomes an inexact double, as in JavaScript |
| Integral floats (`96.0`) count as integers | the schema's `integer` type accepts integral doubles in `JsonSchema.Net`, as in Ajv; fixture `reader/integral-float.json` |
| Pattern `$` | .NET `Regex`, like Python, also matches a final `$` just before a trailing `\n`. When project-service loads the bundled schema, it rewrites each `pattern` keyword's trailing `$` to `\z` (end of string), as the engine does. A test asserts that every schema pattern has the `^…$` shape. Fixture: `invalid-structure/id-trailing-newline.json` |
| Nesting deeper than 256 | refused at stage 3 (`INVALID_JSON`). The editor refuses such documents at stage 5 or 7, so only the stage differs. No shared fixture, as in 003 |

## Fixtures and tests

- `ProjectService.Tests/Parity/DocumentFixturesTests` reads
  `packages/contracts/fixtures/canonical-schema/v1/` and `document-reasons.json` at test time:
  - `valid/*`, `semantic/*`, `reader/*` and `perf/*` must be accepted;
  - `invalid-structure/*` and `refused/*` must be refused at the stage the reasons file names.
- Accepted `valid/*` files are stored byte for byte. The test saves each one, reads it back and
  compares the bytes.
- A new edge case found while implementing becomes a shared fixture, which then runs in all three
  suites (editor, engine, project-service).
