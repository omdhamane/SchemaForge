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
| Python's `json` gives exact big integers; JavaScript gives doubles | values above 2^53 compare differently | all integer fields have maxima ≤ 10 485 760, so both refuse at stage 7; a fixture covers `1e400` and a 20-digit integer |
| `1.0` vs `1` | — | both treat an integral float as an integer (`JSON.parse` can't tell; `jsonschema` accepts integral floats as `integer`), covered by a fixture |
| Duplicate keys | — | last one wins in both |
| Dangerous keys dropped before the schema check | — | same in both, so a top-level `"__proto__"` key doesn't trip `additionalProperties: false` in either |

## Fixtures

The engine's tests read the shared fixtures directly from
`packages/contracts/fixtures/canonical-schema/v1/` (FR-030):

- `invalid-structure/*` → refused at the stage each fixture targets (stage asserted, message not);
- `refused/*` → refused with the expected `reason` (a sidecar `.expected.json` gains a `reason`
  field where missing);
- `valid/*`, `semantic/*`, `perf/*` → accepted.

New fixtures for this contract: `valid/bom-prefixed`, `refused/nan-literal.json`,
`refused/format-version-true.json`, `refused/huge-number.json`, `valid/integral-float`. The editor
runs the same list, so a difference shows up in both suites.
