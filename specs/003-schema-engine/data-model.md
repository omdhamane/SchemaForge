# Data Model: Schema Engine and PostgreSQL SQL Export

**Feature**: `003-schema-engine` · **Date**: 2026-11-08

This feature adds no persistent data. Nothing is stored on the server; the gateway and engine are
stateless. The entities below are request/response shapes, in-memory structures and the files
committed for tests.

## 1. Model document (input)

The `canonical-schema.v1` document from feature 001, unchanged
(`packages/contracts/canonical-schema/v1/canonical-schema.v1.json`; normative summary in
`specs/001-visual-schema-editor/contracts/canonical-schema-v1.md`). Sent as the raw request body.

| Stage | Rule | Source |
|---|---|---|
| Bytes | ≤ 10 MB (10 × 1024 × 1024 bytes) | FR-031, FR-043 |
| Text | strict UTF-8; one leading BOM dropped | FR-031, R5 |
| JSON | `JSON.parse` semantics; `NaN`/`Infinity` refused; `__proto__`, `constructor`, `prototype` keys dropped at every depth | R5 |
| Unicode | every key and string value well-formed (no lone surrogates) | FR-031 |
| Envelope | non-array object with `formatVersion` = 1 | FR-031 |
| Structure | valid against the canonical JSON Schema | FR-031 |

Full pipeline: [contracts/document-parsing.md](contracts/document-parsing.md). `layout` is
validated but never used by generation.

## 2. Document refusal

Returned when a document fails a stage above. Not an `Issue`: there is no model to point into.

| Field | Type | Notes |
|---|---|---|
| `reason` | enum | `TOO_LARGE`, `INVALID_UTF8`, `INVALID_JSON`, `INVALID_UNICODE`, `NOT_A_MODEL`, `UNSUPPORTED_FORMAT_VERSION`, `SCHEMA_VIOLATION` |
| `message` | string | The editor's English message for that reason (same wording as `parse.ts`) |
| `path` | string? | JSON Pointer of the first schema violation (`SCHEMA_VIOLATION` only) |

`reason` is the parity contract (one per refused fixture); messages are informative.

## 3. Issue

As in the shared catalogue (`specs/001-visual-schema-editor/contracts/validation-rules.md`):

| Field | Type | Notes |
|---|---|---|
| `code` | `SF-Vnnn` | Stable; parity contract |
| `severity` | `error` \| `warning` | Fixed per code |
| `targetKind` | `table` \| `column` \| `primaryKey` \| `uniqueConstraint` \| `index` \| `foreignKey` | Same values as the editor's `TargetKind` |
| `targetId` | string | Element ID; parity contract |
| `tableId` | string \| null | Owning table, for focusing in the editor |
| `message` | string | Engine-specific wording, not compared |

Ordering in responses: the editor's order (`compareIssues`): severity (errors first), then
`tableId`, then `code`, then `targetId`, all by code units, so responses are deterministic. Parity compares the `{code, targetId}` **set**.

**Catalogue change in this feature** (research R14): new **SF-V006** (error, any named element,
name contains U+0000); **SF-V040** also covers a string default containing U+0000. SF-V004 is
not reported on a name with SF-V006.

## 4. Validation result

| Field | Type |
|---|---|
| `issues` | `Issue[]` |
| `summary.errors` | integer |
| `summary.warnings` | integer |

## 5. Generation result

Exactly one of:

- **Script**: `{ sql: string, warnings: Issue[] }`. Returned when there are 0 errors.
  `warnings` lists every warning (FR-021).
- **Refusal**: error envelope with code `MODEL_INVALID` plus `issues: Issue[]` (all errors and
  warnings) and `summary`. Returned when there is ≥ 1 error (FR-021, SC-004).

## 6. SQL script (output)

A string with the structure in [contracts/sql-generation.md](contracts/sql-generation.md):

```text
header comment
BEGIN;
for each table in creation order:
    CREATE TABLE (columns, PK, UQs, FKs to earlier tables)
    CREATE [UNIQUE] INDEX … (this table's indexes)
ALTER TABLE … ADD CONSTRAINT … FOREIGN KEY …   (cyclic FKs, ascending FK ID)
COMMIT;
```

Internal planning structures (engine only, never serialized):

| Structure | Contents | Rule |
|---|---|---|
| `NameTable` | element ID → final name (explicit or derived) | naming contract; same result as editor (SC-003) |
| `TableGraph` | edge parent → child for each FK with `parent ≠ child` | |
| `Components` | strongly connected components of `TableGraph` (Tarjan) | an FK is **cyclic** iff child and parent are in the same component, or child = parent |
| `CreationOrder` | tables sorted topologically by non-cyclic FKs; among ready tables, smallest `(lower(name), name, id)` first (code-unit order) | FR-012 |
| `InlineFks[table]` | non-cyclic FKs whose child is| `table`, ascending ID | FR-013 |
| `DeferredFks` | cyclic FKs, ascending ID | FR-014 |

## 7. Golden SQL file (test data)

| Field | Value |
|---|---|
| Path | `packages/contracts/fixtures/sql/v1/<group>/<fixture-name>.sql` |
| Groups | `valid/` (every valid fixture), `semantic/` (every warning-only semantic fixture), `perf/` (the 100-table fixture) |
| Content | engine output, byte for byte (UTF-8, LF, final newline) |
| Rule | a fixture without errors and without a golden fails the test suite (FR-023) |

New fixtures added by this feature (with `.expected.json` where semantic):

| Fixture | Purpose |
|---|---|
| `valid/cycle-two-tables` | A → B → A; both FKs deferred |
| `valid/cycles-multiple` | two independent cycles plus a chain; ordering and FK ID order |
| `valid/unique-index-cycle-target` | cyclic FK targeting a unique index |
| `valid/defaults-canonical` | every default form, mixed case and padding (`  TRUE `, `NOW()`) |
| `valid/types-modifiers` | `char`/`varchar` with and without length, `numeric(p)`, `numeric(p,s)`, `decimal` |
| `semantic/injection-names` | names with `"`, `;`, `--`, `/*`, reserved words, spaces, uppercase (SF-V004 warnings only) |
| `semantic/astral-names` | names with characters above U+FFFF (ordering and byte limits) |
| `semantic/nul-in-name` | SF-V006 (refused) |
| `semantic/nul-in-default` | SF-V040 (refused) |
| `reader/*`, `refused/nan-literal.json`, `invalid-structure/{format-version-true,huge-number}.json` | document parsing parity; see [contracts/document-parsing.md](contracts/document-parsing.md#fixtures) and `document-reasons.json` |

The editor's parity tests read the same fixtures, so every new fixture is checked by both engines.

## 8. Service identity (runtime state)

| Attribute | Value |
|---|---|
| Value | 256 random bits, base64url, no padding (43 characters) |
| Location | `/run/sf-identity/token` on volume `service-identity` |
| Owner / mode | `10001:10001`, `0440` |
| Writer | engine, at process start, via temp file + rename |
| Readers | gateway (volume mounted read-only) |
| Transport | `Authorization: Bearer <token>` on every gateway → engine call |
| Logged | never (log redaction test) |

State transitions:

```text
engine start ──► token written (new value) ──► engine ready
gateway call ──► 401 from engine ──► gateway re-reads token once ──► retry once ──► 401 again → 503 ENGINE_UNAVAILABLE
engine restart ──► old token overwritten ──► requests with old token → 401
```

## 9. Correlation ID

| Attribute | Value |
|---|---|
| Header | `X-Request-ID` |
| Accepted form | `^[A-Za-z0-9._-]{1,64}$` (same as the web container) |
| Otherwise | replaced with a new UUID v4 by the first component that sees it (web Caddy or gateway) |
| Propagation | web → gateway → engine (header); returned in every response header and in the error envelope's `correlationId` |
| Telemetry | span attribute `schemaforge.correlation_id` on the gateway and engine server spans |

## 10. Editor SQL export state

```text
idle ──Generate SQL──► requesting
requesting ──200──► preview(sql, warnings)
requesting ──422 MODEL_INVALID──► refused(issues)
requesting ──422 document reason──► refused(message)      (should not happen for editor models)
requesting ──network error / 413 / 429 / 5xx / timeout 8 s / unexpected body──► unavailable
unavailable ──Try again──► requesting
preview | refused | unavailable ──close──► idle
```

The model and the undo history are never changed by any transition (FR-005).
