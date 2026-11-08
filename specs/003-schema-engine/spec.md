# Feature Specification: Schema Engine and PostgreSQL SQL Export

**Feature Branch**: `003-schema-engine`

**Created**: 2026-11-08

**Status**: Draft

**Input**: User description: "Schema engine and PostgreSQL SQL export for SchemaForge (MVP 1, PostgreSQL only). A user who has designed a model in the editor (feature 001) clicks "Generate SQL" and gets a PostgreSQL DDL script they can preview, copy, and download as a .sql file. The script must be deterministic (the same model always gives byte-identical SQL), dependency-ordered (referenced tables before referencing ones), and use ALTER TABLE for foreign keys that form cycles, including self-references. Every constraint and index gets an explicit name following the shared naming contract, so the database never invents names. Identifiers are quoted exactly when the naming rules say they need quoting. Column defaults are emitted only from the allowed default grammar, and identity columns use PostgreSQL identity syntax. Generation is refused, with the list of errors, when the model has validation errors; warnings are shown but do not block. The engine validates models itself and must report exactly the same issue codes as the editor for every shared fixture in packages/contracts (validation parity), and must open and refuse files by the same rules (size, well-formed Unicode, structure). The editor reaches the engine through the API gateway with versioned endpoints for validate and generate-sql; if the engine is unavailable the editor keeps working and explains that SQL export is temporarily unavailable. SQL is never executed. Must generate SQL for a 100-table / 1,000-column model quickly enough to feel immediate. The engine and the API gateway run as services in the local Compose stack on the internal network, with the gateway also on edge, replacing the internal network anchor. Out of scope: running SQL, SQL import, other dialects, user accounts, server-side storage of models."

## Context

Feature 001 delivered the visual editor, which validates models in the browser and saves them as
`canonical-schema.v1` files. Feature 002 delivered the local Compose stack with an `edge`,
`internal` and `sandbox` network layout. This feature adds the first two real services: a
**schema engine** that validates models and generates PostgreSQL DDL, and an **API gateway** the
editor talks to. It turns a model into something a developer can use: a SQL script.

The shared contracts already exist in `packages/contracts` and `specs/001-visual-schema-editor/
contracts/`: the canonical schema, the validation rule catalogue (issue codes SF-V001 – SF-V091
and the default grammar), the naming contract (derived names, quoting rule, reserved keywords) and
the fixtures. Feature 001 wrote them so that this engine reports and derives exactly the same
results.

## Clarifications

### Session 2026-11-08

- Q: How is the gateway's service identity provisioned locally without secrets? → A: A fresh
  credential is generated each time the stack starts and shared only between gateway and engine;
  nothing committed or user-supplied (FR-044).
- Q: How does this feature meet Constitution VII.3 (OpenTelemetry)? → A: It adds a telemetry
  collector to the local stack, instruments gateway and engine, and brings the web container under
  VII.3 as Article VII item 5 requires (FR-055, FR-055a).
- Q: How is the generated SQL proven valid when the product never executes SQL? → A: CI applies
  every golden script to a disposable PostgreSQL 17 that exists only for the test run (FR-060).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Generate, preview, copy and download SQL (Priority: P1)

A user who has designed a valid model clicks "Generate SQL". A preview shows the PostgreSQL DDL
script for the whole model. The user copies it to the clipboard or downloads it as a `.sql` file,
and can run it themselves against their own database.

**Why this priority**: This is the feature's purpose: turning a diagram into a usable database
definition. Without it, nothing else in this feature has value.

**Independent Test**: Open the `junction-table` fixture in the editor, generate SQL, compare the
preview with the golden SQL file for that fixture, copy it, download it, and compare the
downloaded file with the preview byte for byte.

**Acceptance Scenarios**:

1. **Given** a model without validation errors, **When** the user clicks "Generate SQL", **Then**
   a preview shows the complete script within the time in SC-001.
2. **Given** the preview is open, **When** the user chooses "Copy", **Then** the clipboard holds
   exactly the script shown.
3. **Given** the preview is open, **When** the user chooses "Download", **Then** a file named
   after the model (`<model file name>.sql`, or `untitled.sql` for an unsaved model) is saved,
   identical to the preview.
4. **Given** the same model, **When** SQL is generated any number of times, on any machine,
   **Then** the scripts are byte-identical.
5. **Given** a model with unsaved changes, **When** the user generates SQL, **Then** the script
   reflects the model as currently shown in the editor, unsaved changes included.
6. **Given** two tables where `orders` references `customer`, **When** SQL is generated, **Then**
   `customer` is created before `orders`; and **given** foreign keys that form a cycle or a table
   that references itself, **Then** those foreign keys are added with `ALTER TABLE` after the
   tables they connect exist.

---

### User Story 2 - Errors block generation; warnings don't (Priority: P1)

When the model has validation errors, generation is refused and the user sees every error, each
linking to the affected element. Warnings are listed alongside the script but don't stop it.

**Why this priority**: A script generated from an invalid model would fail in the database or,
worse, create something the user didn't intend. Refusing clearly is part of producing SQL at all.

**Independent Test**: Open a model with one error (SF-V062, incompatible FK types) and one
warning (SF-V012, no primary key); generate SQL; confirm it is refused with the error listed and
that activating the error selects the foreign key. Fix the error; generate again; confirm the
script appears with the warning listed.

**Acceptance Scenarios**:

1. **Given** a model with one or more validation errors, **When** the user clicks "Generate SQL",
   **Then** no script is produced, and the user sees every error with its code, message and the
   element it concerns.
2. **Given** the refusal list, **When** the user activates an error, **Then** the editor brings
   the element into view and selects it, as activating an issue does in feature 001.
3. **Given** a model with warnings but no errors, **When** the user generates SQL, **Then** the
   script is produced and the warnings are listed with it.
4. **Given** any model, **When** both the editor and the engine validate it, **Then** they report
   the same set of issue codes on the same elements, so the editor's status and the engine's
   decision never disagree.

---

### User Story 3 - The editor keeps working when SQL export is unavailable (Priority: P2)

If the schema engine or the gateway is down, slow, or unreachable, the user can still design,
validate (in the browser) and save models. "Generate SQL" explains that SQL export is temporarily
unavailable and lets the user try again.

**Why this priority**: The editor is useful on its own (feature 001). A server problem must not
take that away or lose work.

**Independent Test**: Stop the engine container; generate SQL and confirm the message appears
within the time in SC-005 while editing and saving still work; start the engine; retry and get
the script.

**Acceptance Scenarios**:

1. **Given** the engine or gateway is not reachable, **When** the user clicks "Generate SQL",
   **Then** the editor shows "SQL export is temporarily unavailable" with a retry action, and
   nothing in the model changes.
2. **Given** SQL export is unavailable, **When** the user keeps editing and saves, **Then** both
   work exactly as in feature 001.
3. **Given** the engine comes back, **When** the user retries, **Then** the script is generated
   without reloading the editor.
4. **Given** the engine answers with an unexpected response (not a script, refusal or known
   error), **When** that happens, **Then** the user sees the same "temporarily unavailable"
   message, not a technical error, and the response is logged with its correlation ID.

---

### User Story 4 - The engine judges models exactly like the editor (Priority: P2)

Any client, now the editor and later other services, can send a model to the versioned validate
endpoint and gets the same issues the editor shows. The engine opens and refuses model documents
by the same rules as the editor (size, Unicode, structure, format version), so a file the editor
refuses is refused by the engine too, and vice versa.

**Why this priority**: Later features (the sandbox, collaboration) will rely on the engine as the
authority. Parity is what makes the editor's live validation trustworthy.

**Independent Test**: Run the parity suite: every fixture in `packages/contracts` is sent to the
engine, and its result is compared with the fixture's expected outcome, the same expectations the
editor's contract tests use.

**Acceptance Scenarios**:

1. **Given** each semantic fixture, **When** the engine validates it, **Then** the set of
   `{ code, targetId }` pairs equals the fixture's expected set exactly.
2. **Given** each valid fixture, **When** the engine validates it, **Then** it reports no issues.
3. **Given** each structurally invalid or refused fixture (malformed structure, lone surrogate,
   newer format version), **When** it is sent to the engine, **Then** the engine refuses it with a
   structured error, as the editor refuses to open it.
4. **Given** each naming fixture, **When** the engine derives names, **Then** they equal the
   fixture's expected names exactly.
5. **Given** a document larger than the editor's size limit, **When** it is sent, **Then** it is
   refused before it is processed.

---

### User Story 5 - Engine and gateway run in the local stack (Priority: P3)

`docker compose up` starts the editor, the gateway and the engine. The gateway is the only new
service reachable from the developer's browser; the engine is reachable only from the gateway, on
the internal network. Both follow the same hardening, health and logging rules as the web
container.

**Why this priority**: Constitution X.7 requires every feature to run in the local Compose stack,
and the network rules from feature 002 must hold for the first real services.

**Independent Test**: Start the stack; run the stack checks; confirm the gateway answers on
`127.0.0.1`, the engine does not, the engine cannot reach the outside world, and both are healthy,
hardened and logging JSON.

**Acceptance Scenarios**:

1. **Given** a clean clone, **When** the developer runs the documented start command, **Then** the
   editor, gateway and engine start and report healthy.
2. **Given** the stack is running, **When** the networks are checked, **Then** the gateway is on
   `edge` and `internal`, the engine only on `internal`, and the `internal` network anchor from
   feature 002 is gone.
3. **Given** the stack is running, **When** something on the developer's machine or the `edge`
   network tries to reach the engine directly, **Then** it cannot; only the gateway can.
4. **Given** the stack is running, **When** the services are inspected, **Then** both run as
   non-root users with read-only root filesystems, all capabilities dropped and privilege
   escalation disabled, and both expose `/health/live` and `/health/ready`.

---

### Edge Cases

- **Empty model**: generation succeeds and returns a script with only the header and an empty
  transaction; the preview says the model has no tables.
- **Table with no columns** (warning SF-V011): emitted as `CREATE TABLE "x" ();`, which PostgreSQL
  accepts.
- **Names that need quoting** (uppercase, spaces, reserved words, non-ASCII, embedded double
  quotes, semicolons): quoted with double quotes, embedded double quotes doubled, so no name can
  end a statement or inject SQL.
- **Several foreign keys between the same tables, and multiple independent cycles**: each foreign
  key in a cycle is emitted with `ALTER TABLE`, in a fixed order, so the output stays
  deterministic.
- **A foreign key that targets a unique index** (`unique-index-fk-target` fixture): the index is
  created before the foreign key that depends on it.
- **Defaults**: string defaults are emitted exactly as written (they are already valid literals);
  keyword defaults are emitted in one canonical spelling; a default the editor would reject never
  reaches generation because it is a validation error.
- **Model at the size limit** (10 MB): validated and generated within the time limits; one byte
  over is refused.
- **Model with a newer `formatVersion`**: refused with the same reason the editor gives.
- **Request without the gateway's service identity reaching the engine** (for example a container
  on the internal network calling it directly): refused.
- **Burst of requests from one browser**: the gateway limits the rate and answers with a clear
  "too many requests" error; the editor shows it as temporarily unavailable.
- **Engine slow or hung**: the gateway gives up after a fixed time and returns a "temporarily
  unavailable" error instead of hanging the editor.
- **Stack restarted**: a new service credential is generated; the old one is no longer
  accepted, and the editor needs no action.
- **Collector down**: the gateway, engine and editor keep working; telemetry is dropped, not
  queued without limit, and the services stay healthy.

## Requirements *(mandatory)*

### Functional Requirements

**Generate SQL (editor)**

- **FR-001**: The editor MUST offer a "Generate SQL" action, reachable from the header, the
  command palette and the keyboard, like other commands (feature 001, FR-090).
- **FR-002**: The editor MUST send the model as currently shown (including unsaved changes) to the
  gateway's versioned generate-sql endpoint and show the returned script in a preview.
- **FR-003**: The preview MUST let the user copy the script to the clipboard and download it as a
  UTF-8 `.sql` file named `<model file name without extension>.sql`, or `untitled.sql` for an
  unsaved model. The downloaded file MUST be byte-identical to the script returned.
- **FR-004**: When generation is refused, the editor MUST list every error the engine returned
  (code, message, element) and let the user activate each one to bring the element into view and
  select it (feature 001, FR-071). Warnings returned with a script MUST be listed with it.
- **FR-005**: When the gateway or engine is unreachable, times out, rate-limits the request or
  returns an unexpected response, the editor MUST show "SQL export is temporarily unavailable"
  with a retry action, MUST keep all editing, browser validation and saving working, and MUST NOT
  change the model.
- **FR-006**: The editor MUST reach the gateway without weakening its security policy: no
  `unsafe-inline` or `unsafe-eval`, and any change to the allowed connection targets is made in
  the single policy source from feature 002 (FR-006 there).
- **FR-007**: The editor's client for the gateway MUST be generated from the published API
  contract, not written by hand (Constitution III.4).

**SQL generation (engine)**

- **FR-010**: Generation MUST be deterministic: the same canonical model always yields
  byte-identical output (Constitution V.3). The output MUST contain no timestamps, random values,
  or environment-dependent text.
- **FR-011**: The script MUST be UTF-8 with LF line endings and a final newline, begin with a
  comment header that identifies SchemaForge and the canonical format version, and wrap all
  statements in a single transaction (`BEGIN;` … `COMMIT;`), so a failed run leaves the target
  database unchanged. Directly after `BEGIN;` the script MUST set the session options its text
  depends on (`SET LOCAL standard_conforming_strings = on;` and `SET LOCAL client_encoding =
  'UTF8';`), so a server or role configured otherwise cannot reinterpret string defaults or
  names; for example, with `standard_conforming_strings = off` an allowed default such as
  `'\'';DROP TABLE customer;--'` would otherwise end its string early and run the rest as SQL.
- **FR-012**: Tables MUST be created in dependency order: a table is created after every table it
  references through a foreign key that is not part of a cycle. Where several orders are
  possible, ties are broken by the table name's lowercase form, then the exact name, then the
  table ID, the same stable order the editor uses for focus (feature 001).
- **FR-013**: Each `CREATE TABLE` MUST list the columns in their defined order with their type
  (including length, or precision and scale, where set), `NOT NULL` where the column is not
  nullable, the default where set, and identity where set. Then, as named table constraints, the
  primary key, the unique constraints (in ascending ID order) and the foreign keys to
  already-created tables (in ascending ID order).
- **FR-014**: Foreign keys that are part of a cycle, including a table referencing itself, MUST
  be added after all tables exist, each with
  `ALTER TABLE … ADD CONSTRAINT <name> FOREIGN KEY …`, in ascending foreign key ID order.
- **FR-015**: Each table's indexes MUST be created with `CREATE [UNIQUE] INDEX <name> ON …`
  directly after that table, in ascending index ID order, so every foreign key's target key
  (primary key, unique constraint or unique index) exists before the foreign key is created.
- **FR-016**: Every primary key, unique constraint, index and foreign key MUST be emitted with an
  explicit name: its own name when set, otherwise the name derived by the shared naming contract
  (`specs/001-visual-schema-editor/contracts/naming.md`). PostgreSQL MUST never have to invent a
  name.
- **FR-017**: Identifiers (table, column, constraint and index names) MUST be double-quoted
  exactly when the naming contract says they need quoting: when the name doesn't match
  `^[a-z_][a-z0-9_$]*$`, or its lowercase form is a reserved keyword in the pinned list. Embedded
  double quotes MUST be doubled. Names that don't need quoting MUST NOT be quoted.
- **FR-018**: Column defaults MUST be emitted only in the forms the shared default grammar allows,
  and always in one canonical spelling: numeric and string literals exactly as written after
  trimming; `true`, `false`, `null`, `now()`, `current_timestamp` and `gen_random_uuid()` in
  lowercase.
- **FR-019**: Identity columns MUST use PostgreSQL identity syntax (`GENERATED BY DEFAULT AS
  IDENTITY`) and MUST NOT get a separate default.
- **FR-020**: Foreign keys MUST emit their `ON DELETE` and `ON UPDATE` actions when they differ
  from `NO ACTION`, and list child and parent columns in their defined, paired order.
- **FR-021**: Generation MUST be refused when validation reports one or more errors. The refusal
  MUST include every issue (errors and warnings), each with code, severity, target element and
  message. When there are only warnings, the script MUST be returned together with them.
- **FR-022**: The engine MUST NOT execute SQL and MUST NOT connect to any database (Constitution
  IV.3).
- **FR-023**: Every valid fixture in `packages/contracts` MUST have a committed golden SQL file;
  the engine's output for each MUST equal it byte for byte (Constitution V.3).

**Validation and document parity (engine)**

- **FR-030**: The engine MUST implement every rule in the shared validation catalogue and report
  exactly the `{ code, targetId }` set the catalogue and fixtures define, for every semantic,
  valid and naming fixture in `packages/contracts`. Its tests MUST read those fixtures directly,
  not copies.
- **FR-031**: The engine MUST accept and refuse model documents by the editor's rules: refuse
  documents over 10 MB before processing, invalid UTF-8, text that isn't well-formed Unicode
  (lone surrogates), invalid JSON, documents that fail the canonical JSON Schema, and an unknown
  or newer `formatVersion`; it MUST ignore `__proto__`, `constructor` and `prototype` keys the
  same way the editor does, so both see the same model.
- **FR-032**: The engine MUST compare names case-insensitively, trim whitespace and derive names
  exactly as the shared contracts specify (Unicode default lowercase, ASCII-only trimming, UTF-8
  byte limits), so results don't depend on the implementation language.

**API (gateway and engine)**

- **FR-040**: The gateway MUST expose versioned endpoints under `/api/v1`: one that validates a
  model and returns its issues, and one that generates SQL or returns the refusal. Both MUST be
  described in an OpenAPI 3.1 document in `packages/contracts` (Constitution III.1, III.2), and
  contract tests MUST check both the gateway and the engine against it (V.4).
- **FR-041**: Error responses MUST use the standard envelope `{ code, message, path?,
  correlationId }` (Constitution III.6). A model that fails validation and is refused for
  generation MUST be answered with status 422; a document refused by the parsing rules MUST also
  be answered with 422, except an oversized document, which MUST be answered with 413.
- **FR-042**: The gateway MUST contain no business logic (Constitution II.4): it routes,
  enforces request size and rate limits, applies timeouts, and propagates correlation IDs. It
  MUST NOT validate, transform or generate anything itself.
- **FR-043**: The gateway MUST limit request size to the 10 MB document limit, limit the request
  rate per client, and give up on the engine after a fixed timeout, answering with a "temporarily
  unavailable" error in each case.
- **FR-044**: Every call from the gateway to the engine MUST carry an authenticated service
  identity, and the engine MUST refuse calls without a valid one (Constitution IV.1). In the local
  stack the credential MUST be generated fresh each time the stack starts and shared only between
  the gateway and the engine: it is never committed, never supplied by the user, never logged, and
  the stack still starts without a `.env` file or any secret (feature 002, FR-022). A credential
  from an earlier start MUST NOT be accepted.
- **FR-045**: Each request MUST carry a correlation ID end to end: the browser's (or a generated)
  `X-Request-ID`, forwarded by the gateway to the engine, returned in responses and present in
  both services' logs (Constitution VII.2).

**Local stack and operations**

- **FR-050**: The gateway and the engine MUST run as services in the local Compose stack started
  by the same documented command as feature 002. The gateway MUST join `edge` and `internal`, the
  engine only `internal`. The `internal` network anchor from feature 002 MUST be removed.
- **FR-051**: Only the gateway MUST be published, on `127.0.0.1` only, on a configurable port
  with a documented default. The engine MUST NOT publish a port.
- **FR-052**: Both services MUST run with the web container's hardening: non-root user,
  read-only root filesystem, all Linux capabilities dropped, privilege escalation disabled, no
  host directories or Docker socket mounted, pinned base images, and images scanned in CI with
  the same gate.
- **FR-053**: Both services MUST expose `/health/live` and `/health/ready` and use them as their
  Compose health checks (Constitution VII.1); the gateway's readiness MUST reflect whether it can
  reach the engine.
- **FR-054**: Both services MUST write structured JSON logs with `correlationId`, without model
  contents, SQL text or secrets (Constitution VII.2).
- **FR-055**: The gateway and the engine MUST emit OpenTelemetry traces and metrics
  (Constitution VII.3) to a telemetry collector that this feature adds to the local stack (an ADR
  under Constitution IX.1). A request MUST appear as one trace from the gateway through the
  engine, linked to its correlation ID. As Article VII item 5 requires of the feature that adds the
  collector, the web container MUST also be brought under VII.3 (its exemption ends).
- **FR-055a**: The collector MUST follow the stack's hardening and network rules from feature 002:
  non-root, read-only root filesystem, capabilities dropped, no outside access, no published port.
  The web container's telemetry MUST reach the collector without the web container joining
  `internal` (feature 002, network rule 2). Telemetry MUST NOT contain model contents, SQL text or
  credentials. In this slice the collector writes what it receives to its own log output; a
  telemetry storage or dashboard is out of scope.
- **FR-056**: Each service MUST document its environment variables in its README (Constitution
  VII.4); `.env.example` MUST list any new optional settings, and the stack MUST still start
  without a `.env` file.
- **FR-057**: The stack checks from feature 002 (`infra/compose/verify-stack.mjs`) MUST cover the
  new services: hardening, published ports, network membership, the engine being unreachable from
  `edge` and the host, and the engine having no outside access. The required CI `container` job
  MUST build, scan and test all three images and run the end-to-end suites against the full stack.

**Verification of the generated SQL**

- **FR-060**: CI MUST apply every golden SQL script to a disposable PostgreSQL 17 instance that
  exists only for the duration of the test run, and MUST fail if any script fails to apply or if
  the resulting database contains a constraint or index name that the script did not set
  explicitly (SC-006). This test database is never part of the product or the local stack and
  never receives user input; it runs only scripts generated by the engine from committed fixtures,
  so Constitution IV.3 (no untrusted SQL against a persistent application database) holds. Its use
  is recorded in an ADR under Constitution IX.1.

### Key Entities

- **Model document**: a `canonical-schema.v1` file or in-memory model, as defined by feature 001.
- **Issue**: `{ code, severity, targetKind, targetId, tableId, message }`, as in the shared
  validation catalogue; codes and targets are the parity contract, messages are not.
- **SQL script**: the generated text; deterministic for a given model.
- **Generation result**: either a script plus its warnings, or a refusal listing all issues.
- **Golden SQL file**: the committed expected script for a valid fixture.
- **Service identity**: the credential that proves a call to the engine comes from the gateway. Generated per stack start in the local stack.
- **Telemetry collector**: receives traces and metrics from the gateway, engine and web
  container; writes them to its log output in this slice.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a model of 100 tables and 1,000 columns, the preview shows the complete script
  within 1 second of clicking "Generate SQL" (95th percentile, local stack on the reference
  laptop); for the fixtures, within 300 milliseconds.
- **SC-002**: 100 % of valid fixtures produce output byte-identical to their golden SQL files, and
  generating the same model 100 times yields one distinct output.
- **SC-003**: 0 parity mismatches: for 100 % of shared fixtures, the engine's issue set and derived
  names equal the expected results the editor is tested against.
- **SC-004**: 100 % of models with at least one validation error are refused, and every refusal
  lists every error; 0 scripts are produced from a model with errors.
- **SC-005**: With the engine stopped, the editor shows the "temporarily unavailable" message
  within 10 seconds of clicking "Generate SQL", and 0 edits are lost.
- **SC-006**: 100 % of constraints and indexes in generated scripts carry explicit names; applying
  a generated script leaves no database-invented constraint or index names (verified per FR-060).
- **SC-007**: 0 successful direct connections to the engine from the host or the `edge` network,
  and 0 accepted engine calls without a valid service identity.
- **SC-008**: Names containing double quotes, semicolons, comment markers or reserved words
  produce scripts in which every such name appears only as one correctly quoted identifier
  (injection fixtures pass 100 %).
- **SC-009**: 100 % of golden SQL scripts apply without error to an empty PostgreSQL 17
  database in CI.
- **SC-010**: For 100 % of sampled requests, the collector receives one trace that spans gateway
  and engine and carries the request's correlation ID; stopping the collector causes 0 failed
  user requests.

## Assumptions

- **Scope**: PostgreSQL 17 DDL only, for the whole model. No `DROP` statements, no migration
  scripts or diffs between versions, no SQL import, no other dialects, no running SQL, no user
  accounts, no server-side storage of models (as stated).
- **No authorization yet**: without user accounts or stored projects, there is nothing to
  authorize per user (Constitution IV.2 applies once projects exist). Endpoints are reachable only
  from the developer's machine (`127.0.0.1`).
- **Live validation stays in the browser**: the editor keeps validating locally on every change
  (feature 001). The engine's verdict is used when generating SQL, and the validate endpoint
  serves other clients and parity tests.
- **Identity mode**: `GENERATED BY DEFAULT AS IDENTITY`, so explicit values (seed data) can still
  be inserted. `ALWAYS` is a possible later option.
- **Schema**: objects are created in the database's default schema (no schema qualification); the
  script doesn't create or set a schema.
- **Script header**: names SchemaForge, the canonical format version and the generator version; it
  contains no model name, file name, timestamp or user data, so it is deterministic and leaks
  nothing.
- **Performance reference**: the reference laptop from feature 001 (i5-1135G7, 16 GB) with the
  local stack, and the 100-table perf fixture from `packages/contracts`.
- **Gateway port**: a configurable `127.0.0.1` port with a documented default that doesn't clash
  with the editor's.
- **Architecture fit**: the README's planned services: `services/api-gateway` and
  `services/schema-engine`; language and framework choices belong to the plan.
- **Telemetry scope**: the collector receives and logs telemetry; choosing and running a
  telemetry backend (storage, dashboards, alerting) is a later decision.
- **Constitution I.4 and IX.1**: the service identity mechanism, the telemetry collector and the
  CI test database are recorded in ADRs during planning.
