# Research: table data editor

## R1 – Values as text with three states

- **Decision**: a value is a string in PostgreSQL's input form, `null`, or absent (not set).
- **Rationale**: text keeps every type lossless (bigint, numeric, timestamps) in JSON and maps
  directly to an SQL literal; "absent" lets defaults and identity apply.
- **Alternatives**: JSON numbers and booleans (lossy for bigint/numeric, two encodings per type).

## R2 – Data issues in the existing validation catalogue

- **Decision**: codes `SF-V100` – `SF-V108` in the same engine, severity error, target kind
  `row` with an optional `columnId`.
- **Rationale**: one Valid badge, one refusal path (`MODEL_INVALID`), one parity mechanism
  (semantic fixtures), and the existing OpenAPI code pattern `SF-V[0-9]{3}` stays.
- **Alternatives**: a separate data-check endpoint (a second refusal path and parity suite).

## R3 – One INSERT per row, topological order

- **Decision**: per-row statements in a stable topological order; cycles refused (`SF-V107`).
- **Rationale**: foreign keys are not deferrable, so rows must be ordered; per-row statements let
  a sandbox error point at one row (comment before each); deterministic output for goldens.
- **Alternatives**: multi-row INSERT per table (cannot order self-referencing rows; an error
  can't name its row); inserting before adding foreign keys (changes the DDL's shape and every
  golden).

## R4 – Data errors refuse generation

- **Decision**: like schema errors. The sandbox then proves rows that pass the checks; anything
  PostgreSQL still rejects is shown exactly. SC-002 covers agreement: a test forces each violating
  fixture's INSERTs through PostgreSQL (bypassing the refusal) and expects the predicted SQLSTATE.
- **Alternatives**: a sandbox-only "allow data errors" mode (new request field, new orchestrator
  path, and SQL the engine knows is wrong).

## R5 – Read-back in the worker

- **Decision**: after success, `SELECT col::text … ORDER BY ctid LIMIT 100` and `count(*)` per
  table created by the run, as the run role, within the run's deadline.
- **Rationale**: the worker already introspects the catalog there; text casts keep values exact.

## R6 – Grid without a library

- **Decision**: a hand-written ARIA grid (table markup, roving tab stop), all rows rendered
  (≤ 1,000), cell editors from native inputs.
- **Rationale**: no dependency, CSP-safe, accessible by construction.
