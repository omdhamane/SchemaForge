# Research: SQL import

**Feature**: [spec.md](spec.md) · **Plan**: [plan.md](plan.md) · **Date**: 2026-11-24

Every unknown in the Technical Context is resolved below; nothing is marked NEEDS CLARIFICATION.

## R1. Parser: hand-written lexer and recursive-descent parser

- **Decision**: Write the PostgreSQL lexer and a recursive-descent parser for the supported subset
  in Python, in the engine's new `sqlimport` package. Statements outside the subset are recognised
  only by their leading keywords and skipped to the next top-level `;`.
- **Rationale**:
  - The subset is small (three statement forms plus transaction and `SET`).
  - Exact control over line and column positions, error recovery per statement, nesting depth
    and a cooperative deadline is what FR-030 – FR-036 and FR-050 – FR-053 need.
  - No new dependency (IX.1, IX.2).
  - No C extension in the engine image.
  - The code is easy to make linear-time: a single pass, no regular-expression backtracking.
- **Alternatives considered**:
  - **`pglast` (libpg_query bindings)**: PostgreSQL's real grammar, but it:
    - is a native extension with its own CVE surface;
    - gives no per-clause "unsupported" reporting without a large AST walker;
    - fails the whole input on the first syntax error;
    - pins the engine to a C toolchain.
  - **`sqlglot`**: multi-dialect, permissive; it silently normalises or drops constructs (the
    opposite of FR-030), and it is large.
  - **A parser generator (Lark)**: a new dependency, and an Earley-style parser can be super-linear
    on hostile input.

## R2. Lexical fidelity

- **Decision**: The lexer follows PostgreSQL 17 (`scan.l`) for:
  - whitespace and the line endings LF, CRLF and CR;
  - `--` comments, and nested `/* */` comments, depth-counted;
  - identifiers, folded with Unicode default lowercase; quoted identifiers with doubled quotes;
  - single-quoted strings with doubled quotes; `E'…'` with backslash escapes;
  - dollar-quoted strings (`$$…$$`, `$tag$…$tag$`);
  - numbers, operators and punctuation.

  Each token carries its line and column; columns count UTF-16 code units, matching the editor's
  textarea. A leading BOM is dropped.
- **Rationale**: statement splitting and names must be what PostgreSQL would see (FR-011), so a
  `;` inside a string, comment or dollar quote never splits a statement. Unicode lowercase
  matches feature 003 FR-032.
- **Alternatives considered**: splitting on `;` with regular expressions, which breaks on strings
  and dollar quotes and invites backtracking.

## R3. Limits and the deadline

- **Decision**:
  - **Size**: 1 MiB (1,048,576 bytes). The gateway route caps the body at this size (413
    `REQUEST_TOO_LARGE`), and the engine checks again.
  - **Decoding**: strict UTF-8; NUL bytes and lone surrogates are refused (422 `SQL_REFUSED`).
  - **Statement count**: capped at 10,000, counting empty statements, checked while splitting
    (422 `SQL_REFUSED`).
  - **Nesting**: parentheses depth capped at 64 and comment nesting at 64 (beyond is a syntax
    error).
  - **Parse time**: 3 s, enforced cooperatively. Every loop checks a monotonic deadline every 1,024
    tokens or characters. Parsing runs in a worker thread (`anyio.to_thread`) so the event loop
    keeps serving requests; past the deadline it raises, giving 504 `IMPORT_TIMEOUT` with the
    standard envelope.
- **Rationale**: FR-050 – FR-053, SC-005. A cooperative deadline is reliable because all work is
  bounded loops in our own code (Python threads can't be killed); 3 s is under the gateway's 5 s
  engine timeout.
- **Alternatives considered**:
  - a subprocess per import: overhead, and new process management;
  - `signal.alarm`: main thread only, not available under Uvicorn workers on Windows development
    machines.

## R4. Model building and reference resolution

- **Decision**: Parse every statement into a small AST first, then build the model in a second
  pass:
  1. tables, in script order;
  2. columns and inline constraints;
  3. table constraints;
  4. `ALTER TABLE` constraints;
  5. indexes;
  6. foreign keys, resolved last against the final set of tables, columns and keys.

  Inline `REFERENCES t` without columns targets `t`'s primary key, as in PostgreSQL. Duplicates and
  missing targets become report items, not exceptions (FR-035).
- **Rationale**: FR-016 (order-independent references) and a clean split between syntax (parser)
  and meaning (builder), each unit-testable.
- **Alternatives considered**: building the model while parsing, which makes forward references
  and error recovery hard.

## R5. Types, serial, unsupported types

- **Decision**:
  - A table maps PostgreSQL spellings to the 20 canonical types: `int`/`int4`, `int2`, `int8`,
    `bool`, `float4`, `float8`, `decimal`/`numeric`, `character`/`char`,
    `character varying`/`varchar`, `timestamp [without time zone]`,
    `timestamp with time zone`/`timestamptz`, `time [without time zone]`, …
  - Length, precision and scale are kept when the canonical type accepts them (feature 001
    FR-022).
  - `serial`, `smallserial` and `bigserial` become identity columns (clarification), reported as
    `changed` (`SF-I004`).
  - Every other type, including arrays, `time with time zone`, `citext`, `money`, enums and
    domains, becomes `text` (clarification), reported as `changed` (`SF-I003`).
  - `GENERATED ALWAYS AS IDENTITY` becomes identity, reported as `changed` (`SF-I012`), because the
    model holds only `BY DEFAULT`.
- **Rationale**: one rule applied the same way every time (FR-014); the round trip is unaffected,
  since generated SQL uses only canonical spellings and `BY DEFAULT`.
- **Alternatives considered**: skipping the column, which breaks keys and relationships that
  reference it.

## R6. Defaults

- **Decision**: Parse `DEFAULT <expr>` as a token sequence up to the next column-constraint keyword
  or a top-level `,` or `)`. Accept it only if the shared default grammar
  (`validation/defaults.py`) accepts the text; then store it in the canonical spelling (feature 003
  FR-018). Otherwise drop it and report `SF-I005` with the original text.

  `DEFAULT nextval('…')` on an integer column is dropped and reported; it is not turned into
  identity, which would be a guess.
- **Rationale**: one grammar for the editor, the generator and the importer (FR-033).

## R7. Names: folding, qualification, derived names

- **Decision**:
  - Unquoted identifiers are folded to lowercase; quoted identifiers are kept exactly (FR-015).
  - `public.x` is read as `x`; other qualifications skip the statement (`SF-I010`).
  - Names colliding after folding (`"Order"` and `order` are distinct in PostgreSQL and in the
    model; only exact duplicates collide) are reported (`SF-I009`).
  - For constraints and indexes, the builder computes the derived name with the shared naming
    contract (`validation/naming.py`). If the written name equals it, `name` is set to `null`
    (FR-017).
- **Rationale**: the round trip (FR-040, FR-041), since the generator writes derived names
  explicitly.

## R8. IDs

- **Decision**: The engine has no ID generator today (`identity.py` is the service credential), so
  `sqlimport/ids.py` adds a small one. It produces ULIDs (48-bit time plus 80 random bits, Crockford
  base32, matching the canonical patterns such as `^tbl_[0-9A-HJKMNP-TV-Z]{26}$`) with the canonical
  prefixes (`tbl_`, `col_`, `pk_`, `uq_`, `idx_`, `fk_`), monotonic within an import, in element
  order, using `secrets` for randomness. Tests inject a seeded generator; the round-trip comparison maps IDs by element
  position and name.
- **Rationale**: valid canonical documents (FR-018); deterministic tests.

## R9. Request and response shape

- **Decision**:
  - **Request**: `POST /api/v1/import-sql` with `Content-Type: text/plain; charset=utf-8` and the
    script as the body. Raw text lets the 1 MiB limit count the script's own bytes, and avoids
    JSON escaping overhead.
  - **Success (200)**: `{ document, summary, report }`, where `document` is a canonical v1 document
    with `layout.tables` empty and the default viewport.
  - **Refusals**: 413 (size), 415 (content type), 422 `SQL_REFUSED` (encoding, count), 429, 503 and
    504 (`ENGINE_TIMEOUT` from the gateway, `IMPORT_TIMEOUT` from the engine), all with the
    standard envelope.
- **Rationale**: matches feature 003's endpoints and error handling (FR-054, FR-055).

## R10. Editor flow and layout

- **Decision**:
  - `ImportSqlDialog`: a labelled textarea, a file chooser (`.sql`, read with `File.text()` after
    a size check), and "Read script", which calls the endpoint.
  - The summary and report render in the same dialog; the user confirms with "Import" (or "Import
    with N problems") or cancels.
  - On confirm, the editor lays the model out in the existing layout worker (positions only, ELK
    layered with fold, ADR-0003), then:
    - signed out, `load()`s it after the unsaved-changes question;
    - signed in, creates the project with the laid-out document through the existing
      `projectSession.importFile` path (kind `import`).
- **Rationale**: one dialog for every entry point (FR-001 – FR-007); layout reuses tested code;
  `load()` already clears undo history (feature 006).

## R11. Reporting codes

- **Decision**: A small catalogue, `SF-I001` – `SF-I014`, kept in `contracts/supported-subset.md`
  and as data in `packages/contracts/fixtures/sql-import/v1`. Each code has a severity
  (`skipped`, `changed` or `error`), a message template and the element it attaches to. Items are
  ordered by line, then column.
- **Rationale**: stable codes make the report testable and translatable (FR-036).

## R12. Testing strategy

- **Decision**:
  - Unit tests, written first: lexer (every token kind, positions, hostile cases), parser (each
    statement and clause form, recovery), types, defaults, build (resolution, naming, IDs) and
    report ordering.
  - **Golden round trip** over every `fixtures/sql/v1/valid/*.sql`: import, compare with the model
    ignoring IDs and layout, then generate and compare byte for byte (FR-040, FR-041).
  - **Import fixtures** (`fixtures/sql-import/v1`): input `.sql` → expected report items and
    summary.
  - **Security**: limits, deadline (a 1 MiB input of nested parentheses or comments), a
    no-database-import assertion.
  - **Contract**: `openapi-core` for the engine, gateway route tests.
  - **Editor**: component tests (dialog states), e2e local (keyboard, axe, report reachability) and
    `@stack` (project import).
  - **Perf** (report-only in CI): the 100-table script through the gateway.
- **Rationale**: Constitution V.1, V.3 – V.6, V.8.
