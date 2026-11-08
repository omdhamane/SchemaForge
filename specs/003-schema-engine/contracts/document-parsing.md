# Contract: Document parsing parity (FR-031)

The engine accepts and refuses request bodies exactly as the editor opens files
(`apps/web/src/domain/serialization/parse.ts`). Stages run in this order; the first failure wins.

| # | Stage | Editor (TypeScript) | Engine (Python) | Refusal `reason` | Editor message |
|---|---|---|---|---|---|
| 1 | Size | `size > 10 485 760` | `len(body) > 10_485_760` (and gateway body limit) | — (413 `DOCUMENT_TOO_LARGE`) | The file is larger than 10 MB. |
| 2 | UTF-8 | `TextDecoder("utf-8", {fatal: true})`; one leading BOM removed | `body.decode("utf-8-sig")` (strict); `utf-8-sig` removes one leading BOM only | `INVALID_UTF8` | The file is not valid UTF-8 text. |
| 3 | JSON | `JSON.parse` with a reviver that drops `__proto__`, `constructor`, `prototype` | `json.loads` with `object_pairs_hook` dropping the same keys and `parse_constant` raising on `NaN`, `Infinity`, `-Infinity` | `INVALID_JSON` | The file is not valid JSON. |
| 4 | Unicode | `isWellFormed()` on every string value and key, recursively | every string value and key encodes with `str.encode("utf-8")` (strict; a lone surrogate raises) | `INVALID_UNICODE` | The file contains invalid Unicode text. |
| 5 | Envelope | non-null, non-array object with an own `formatVersion` key | `isinstance(data, dict) and "formatVersion" in data` | `NOT_A_MODEL` | This file is not a SchemaForge model. |
| 6 | Version | `formatVersion === 1` | `type(v) in (int, float) and v == 1` — **excluding `bool`** (`True == 1` in Python) | `UNSUPPORTED_FORMAT_VERSION` | Unsupported format version `<value>`. This editor opens version 1 files. |
| 7 | Structure | Ajv (standalone) against `canonical-schema.v1.json` | `jsonschema` Draft 2020-12 validator against the same file | `SCHEMA_VIOLATION`, `path` = JSON Pointer of the first error | This file is not a valid SchemaForge model: … |

After stage 7 the editor reconciles `layout` (feature 001); generation and validation never read
`layout`, so the engine skips that step.

## Language differences handled explicitly

| Difference | Risk | Handling |
|---|---|---|
| Python's `utf-8` keeps a BOM as U+FEFF | BOM-prefixed files refused by the engine only | `utf-8-sig` (stage 2) |
| Python's `json` accepts `NaN`, `Infinity` | engine accepts a file the editor refuses | `parse_constant` raises (stage 3) |
| `True == 1` in Python | `"formatVersion": true` accepted by the engine | explicit `bool` exclusion (stage 6); `jsonschema` already distinguishes booleans in `const` |
| Python's `json` gives exact big integers; JavaScript gives doubles | a 400-digit layout coordinate is `Infinity` (not an integer) in JavaScript but a valid `int` in Python; layout `x`/`y` have no maximum | the engine parses every number as a double (`parse_int=float`), exactly like `JSON.parse`; fixture `invalid-structure/layout-huge-integer.json`, plus `huge-number.json` for `1e400` |
| A pattern's final `$` | Python's `re` also matches `$` before a final newline, so an ID ending in `
` passes in Python and fails in Ajv | the engine replaces the `pattern` keyword with one that treats a final `$` as end of string; a test asserts every schema pattern has the supported `^…$` shape; fixture `invalid-structure/id-trailing-newline.json` |
| Nesting deeper than Python's recursion limit | `json` raises `RecursionError` | refused as `INVALID_JSON`; the editor refuses such a document too, at stage 5 or 7, so only the stage differs. No shared fixture (only reachable with very deep nesting) |
| `1.0` vs `1` | — | both treat an integral float as an integer (`JSON.parse` can't tell; `jsonschema` accepts integral floats as `integer`), covered by a fixture |
| Duplicate keys | — | last one wins in both |
| Dangerous keys dropped before the schema check | — | same in both, so a top-level `"__proto__"` key doesn't trip `additionalProperties: false` in either |

## Fixtures

The engine's tests read the shared fixtures directly from
`packages/contracts/fixtures/canonical-schema/v1/` (FR-030). Both the editor
(`apps/web/tests/contract/document-fixtures.test.ts`) and the engine assert:

- `valid/*`, `semantic/*`, `reader/*`, `perf/*` → accepted;
- `invalid-structure/*` and `refused/*` → refused at the stage that
  `document-reasons.json` names for the file (messages are not compared).

`document-reasons.json` lives at the fixture root, not as sidecar files, because existing editor
suites read every file in `invalid-structure/` and `refused/`. A contracts test checks that it
lists exactly those files.

Fixtures added for this contract (T014), placed where the existing suites' rules allow:

| File | Expected | Why there |
|---|---|---|
| `reader/bom-prefixed.json` | accepted | `valid/` files must re-serialize byte for byte; a BOM can't |
| `reader/integral-float.json` (`"formatVersion": 1.0`, `"x": 96.0`) | accepted | same |
| `refused/nan-literal.json` | `INVALID_JSON` | refused before the schema check |
| `invalid-structure/format-version-true.json` | `UNSUPPORTED_FORMAT_VERSION` | the schema also rejects it, as the folder requires |
| `invalid-structure/huge-number.json` (`1e400` and a 20-digit integer) | `SCHEMA_VIOLATION` | same |
| `invalid-structure/id-trailing-newline.json` | `SCHEMA_VIOLATION` | same (found while implementing T017) |
| `invalid-structure/layout-huge-integer.json` | `SCHEMA_VIOLATION` | same (found while implementing T017) |

The editor refused or accepted each of these exactly as listed before the engine existed.
