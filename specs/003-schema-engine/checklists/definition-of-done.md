# Definition of Done: feature 003 (schema engine and PostgreSQL SQL export)

Constitution Article X, with evidence. Local evidence: [quickstart-run.md](quickstart-run.md).
CI evidence: the pull request's checks (`quality`, `engine`, `sql-golden`, `e2e`, `e2e-services`,
`container`, `security`).

- [x] **X.1 Acceptance criteria pass, with evidence.**
  US1 – US5 each have an end-to-end test: `apps/web/tests/e2e/sql-us1-generate.spec.ts`,
  `sql-us2-refusal.spec.ts`, `sql-us3-unavailable.spec.ts` (preview and stack variants), the
  parity suites (US4: 78 fixtures through the API, 0 mismatches) and `verify-stack.mjs` (US5).
  Success criteria: SC-001 (100-table preview p95 163 ms, fixtures 24 ms), SC-002 (23 goldens
  byte-identical, 100 runs → 1 output, shuffled input → same bytes), SC-003 (0 mismatches),
  SC-004 (every error fixture refused, no `sql` field), SC-005 (message within 10 s with the
  engine stopped or no gateway), SC-006 and SC-009 (goldens apply to PostgreSQL 17.11, no invented
  names), SC-007 (engine unreachable from host, `edge`, `telemetry`; no call accepted without the
  current credential), SC-008 (injection names only inside quoted identifiers;
  `tests/security/test_injection.py` and the golden applies), SC-010 (one trace web → gateway →
  engine; collector down → requests still 200).
- [x] **X.2 Contracts updated, contract tests pass.**
  `packages/contracts/openapi/schema-engine.v1.yaml` (OpenAPI 3.1, validated); engine responses
  checked with `openapi-core`, gateway responses with Ajv; generated editor client and engine
  models under `pnpm contracts:check`; shared catalogue gains SF-V006 and the SF-V040 NUL rule;
  `document-reasons.json`, new fixtures and 23 golden SQL files.
- [x] **X.3 Unit and integration tests cover critical paths.**
  Engine: parsing stages, every rule, naming, quoting, ordering, rendering, identity, API,
  telemetry (coverage ≥ 80 %, measured 97 %+). Gateway: proxy, limits, health, logs, contract,
  telemetry. Editor: request helper, dialog states, command; `e2e:services` against real services.
- [x] **X.4 Security and authorization reviewed.**
  Per-start service credential (ADR-0007) with negative tests (missing, wrong, previous start);
  engine on `internal` only; no database driver (lockfile test); SQL never executed by the
  product; session options set in every script (T035a, verified with
  `standard_conforming_strings=off`); oversize, rate-limit and timeout tests; logs and spans free
  of bodies, SQL and tokens (tests and collector log checked); images scanned (0 HIGH/CRITICAL with
  a fix), package managers removed from runtimes, all containers non-root and read-only.
- [x] **X.5 Logs and errors are actionable.**
  JSON logs with `correlationId` in web, gateway and engine; the same ID in responses, envelopes
  and traces; error envelope codes per the contract; the editor explains refusals per element and
  unavailability with a retry.
- [x] **X.6 Documentation updated.**
  Service READMEs (variables, endpoints, logs, images), `infra/compose/README.md`, root README,
  `.env.example`, ADR-0007 – ADR-0009 with measured results, research R14 – R15, contracts updated
  to the as-built design (collector image, OTLP/HTTP).
- [x] **X.7 Runs in the local Docker Compose environment.**
  `docker compose up --build -d --wait` starts web, gateway, engine and collector with no `.env`
  and no secrets; `verify-stack.mjs` passes; the container e2e suite passes against it.

Open items for the project owner:
- ~~Accept ADR-0007, ADR-0008 and ADR-0009~~ — accepted 2026-11-08 by the project owner.
- Record the first green CI run of `sql-golden`, `e2e-services` and the extended `container` job
  in quickstart-run.md, and add the new jobs to the required status checks.
