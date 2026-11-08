# Contracts (`packages/contracts`)

Shared, language-neutral contracts for SchemaForge (Constitution Article III):

| Path                                           | Contents                                                                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `canonical-schema/v1/canonical-schema.v1.json` | **Authoritative** JSON Schema (draft 2020-12) for the saved model file                                                    |
| `fixtures/canonical-schema/v1/`                | Test fixtures: `valid/`, `semantic/`, `invalid-structure/`, `refused/`, `perf/`                                           |
| `naming/`                                      | Inputs to the default-name algorithm, e.g. the PostgreSQL 17 reserved-keyword list                                        |
| `generated/ts/`                                | Generated TypeScript types and the precompiled Ajv validator. **Do not edit**                                             |
| `scripts/`                                     | `generate.ts` (code generation) and `generate-perf-fixture.ts` (performance fixture)                                      |

Normative descriptions live in
[`specs/001-visual-schema-editor/contracts/`](../../specs/001-visual-schema-editor/contracts/)
(`canonical-schema-v1.md`, `serialization.md`, `validation-rules.md`, `naming.md`). If a document
and the JSON Schema disagree, the JSON Schema wins and the document is corrected.

## Commands

| Command                                | What it does                                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `pnpm --filter contracts generate`     | Regenerates `generated/ts/` from the JSON Schema                                                   |
| `pnpm --filter contracts perf-fixture` | Regenerates `fixtures/canonical-schema/v1/perf/large-100t-1000c.json` from its fixed seed          |
| `pnpm --filter contracts check`        | Fails if generated code or the perf fixture is out of date (`pnpm contracts:check`; a CI gate)     |
| `pnpm --filter contracts test`         | Contract tests: every fixture is accepted or rejected as its folder says                           |

## Changing the schema

1. Edit `canonical-schema/v1/canonical-schema.v1.json` and the matching contract document.
2. Run `pnpm --filter contracts generate` and commit the regenerated files with the schema change.
   CI runs `contracts:check` and fails when they differ (Constitution III.4).
3. Add or update fixtures (below) so the change is covered in both directions.
4. Update the consumers in the same change: `apps/web` (domain types, parser, serializer) and, once
   it exists, the schema engine (see "Parity obligation").

## Adding fixtures

- `valid/`: files that must be accepted, structurally and semantically.
- `semantic/`: structurally valid files with semantic errors; each declares the issue codes it
  must produce (see the existing files and `validation-rules.md`).
- `invalid-structure/`: files the JSON Schema must reject, one structural rule per file.
- `refused/`: files the reader must refuse before the schema check (invalid JSON, invalid Unicode).
- `reader/`: files the reader must **accept** although their bytes are not canonical (a leading
  UTF-8 BOM, `1.0` for an integer). Kept out of `valid/`, whose files must re-serialize byte for
  byte (feature 003).
- `document-reasons.json`: the refusal stage (`INVALID_JSON`, `SCHEMA_VIOLATION`, …) of every file
  in `invalid-structure/` and `refused/`. The editor and the schema engine both check it
  (`specs/003-schema-engine/contracts/document-parsing.md`); a contracts test keeps it complete.
- `perf/`: generated only (`perf-fixture`), never edited by hand.

Fixture files are canonical (`serialization.md`): keys sorted, 2-space indent, trailing newline.
The contract tests pick up new files automatically.

## Parity obligation (feature 003)

`services/schema-engine` (Python, feature 003) must consume the same files and agree with the
editor: the same JSON Schema, the same fixtures with the same outcomes and issue codes, and
byte-identical canonical serialization
(`json.dumps(obj, sort_keys=True, indent=2, ensure_ascii=False) + "\n"`). Its tests must read this
folder's fixtures, not copies of them.

## Versioning

- `formatVersion` is an integer; files carry `"formatVersion": 1` today.
- Additive, optional fields keep the same version.
- Any breaking change (a removed or renamed field, a tighter constraint, a changed meaning) creates
  `canonical-schema/v2/` in a new folder, with a migration from v1 and new fixtures. v1 stays
  readable (Constitution III.1).
- The editor refuses files with an unknown `formatVersion` instead of guessing.
