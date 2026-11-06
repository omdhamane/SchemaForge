<!--
Sync Impact Report
==================
Version change: 1.0.1 → 1.0.2 (PATCH, 2026-11-06)
- Article VII: added item 5, which defines "service" for this article and scopes item 3
  (OpenTelemetry). Edge components that only serve static files meet items 1 and 2, and are exempt
  from item 3 until the stack has a telemetry collector; the feature that adds the collector brings
  them under item 3.
- Rationale for PATCH: clarifies the scope of an existing principle; no principle is added,
  removed, or redefined for any component with business logic or an API.
- Trigger: /speckit-analyze of feature 002 (finding C1) found that an ADR cannot set aside a MUST.
- ADR: docs/adr/0005-scope-observability-to-services.md.
- Templates: no change needed (plan/spec/tasks templates do not restate Article VII).

Previous change
---------------
Version change: 1.0.0 → 1.0.1 (PATCH, 2026-11-06)
- Removed the Article X temporary Docker amendment. Its own expiry condition is met: Docker Desktop
  4.98 (Engine 29.9.2, Compose v5.6.1) is installed on the primary development machine.
  Item X.7 ("runs in the local Docker Compose environment") now applies to every feature without
  exception. Features verified natively under the amendment (001-visual-schema-editor) keep their
  tracked "Compose verification pending" item until they run in Compose; it MUST be cleared before
  the MVP 1 release, as the amendment required.
- Rationale for PATCH: no principle is added, removed, or redefined; a time-limited clause expired.
- ADR: docs/adr/0004-retire-docker-amendment.md.

Previous change
---------------
Version change: template (unversioned) → 1.0.0
Source: docs/governance/constitution-draft.md (Draft v0.1), adopted in full.

Modified principles (template placeholder → ratified title):
- [PRINCIPLE_1_NAME] → I. Spec-Driven Development
- [PRINCIPLE_2_NAME] → II. Service Ownership & Boundaries
- [PRINCIPLE_3_NAME] → III. Contracts & Versioning
- [PRINCIPLE_4_NAME] → IV. Security
- [PRINCIPLE_5_NAME] → V. Testing & Quality Gates

Added sections:
- VI. Coding Standards
- VII. Observability & Operability
- VIII. User Experience & Accessibility
- IX. Simplicity
- X. Definition of Done (including the temporary Docker amendment)
- Governance rules populated from the draft

Removed sections:
- [SECTION_2_NAME] / [SECTION_3_NAME] template slots: the draft defines no content outside
  the ten articles and Governance, so these slots were dropped rather than invented.

Editorial changes (no semantic change):
- Article I.1 "No production code MUST be written without..." rephrased as
  "Production code MUST NOT be written without..." (same obligation, RFC 2119 form).
- Skill names written as `/speckit-analyze` / `/speckit-implement` to match the installed
  Spec Kit 1.3.1 Claude integration (hyphen separator).

Follow-up TODOs:
- docs/governance/constitution-draft.md deleted after verification.
- Track expiry of the Article X temporary Docker amendment. (Done in 1.0.1.)
-->

# SchemaForge Constitution

Keywords **MUST / MUST NOT / SHOULD** follow RFC 2119.

## Core Principles

### I. Spec-Driven Development

1. Production code MUST NOT be written without an approved `spec.md`, `plan.md`, and
   `tasks.md` in `specs/NNN-*/`.
2. Every requirement has a stable ID (`FR-xxx`, `NFR-xxx`, `US-x`). Every task, PR, and
   acceptance test MUST reference the IDs it satisfies.
3. `/speckit-analyze` MUST pass (no unresolved inconsistencies) before `/speckit-implement`.
4. Any deviation from an approved plan MUST be recorded as an ADR in `docs/adr/` before merging.

**Rationale:** traceability from requirement → code → test is what lets the team explain and
audit the system.

### II. Service Ownership & Boundaries

1. Each service owns its code, data store, contract, Dockerfile, and tests. Ownership is
   declared in `CODEOWNERS`.
2. A service MUST NOT read or write another service's database. Cross-service data access goes
   through published APIs or events only.
3. Services MUST NOT import each other's source code. The only shared code is
   `packages/contracts` and clients generated from it.
4. The API gateway MUST NOT contain business logic. It does routing, authentication checks,
   rate limiting, and correlation only.
5. Service boundaries follow business capabilities, not programming languages.

### III. Contracts & Versioning

1. Public REST APIs MUST be versioned under `/api/v{n}`. Breaking changes require a new major
   version; the previous version is supported for a documented deprecation window.
2. Every REST API MUST have an OpenAPI 3.1 document; every RabbitMQ event MUST have an
   AsyncAPI/JSON Schema definition in `packages/contracts`.
3. The canonical schema model (`canonical-schema.v{n}.json`) is the single source of truth for
   database models across all services.
4. Clients MUST be generated from contracts, never hand-written. CI MUST fail if contracts and
   generated clients diverge.
5. Events MUST carry: `eventId`, `eventType`, `eventVersion`, `occurredAt`, `correlationId`,
   `projectId`, `idempotencyKey`. Consumers MUST be idempotent.
6. Errors MUST use the standard envelope `{ code, message, path?, correlationId }`. Revision
   conflicts → `409`; validation failures → `422`.

### IV. Security

1. **Zero trust between services:** every internal call MUST carry an authenticated service
   identity; every service MUST perform its own authorization. Gateway authentication is not a
   substitute.
2. Authorization MUST be checked on every project read/write. A client-supplied project ID is
   never proof of access.
3. **Untrusted SQL MUST NEVER be executed against any persistent application database**, under
   any configuration, including development.
4. Docker alone is NOT treated as a sufficient isolation boundary for untrusted workloads.
   Production sandbox execution MUST use a dedicated isolation layer (microVM or equivalent)
   approved by ADR.
5. Sandbox workers MUST run with: non-superuser DB roles, no outbound network, no access to
   internal service networks or cloud metadata endpoints, CPU/memory/disk/process/time limits,
   dropped Linux capabilities, read-only root filesystem, and no Docker socket.
6. Until a later ADR expands it, the sandbox MUST only accept DDL generated by the schema engine.
7. Secrets MUST NOT be committed. Configuration comes from environment variables or a secret
   store; `.env.example` documents required keys.
8. Security baseline: OWASP ASVS Level 2. Dependencies and container images MUST be scanned
   in CI.

### V. Testing & Quality Gates

1. Domain logic (validation, DDL generation, revision rules) MUST be developed test-first.
2. Minimum coverage: 80% line coverage on domain and application layers. Coverage is a floor,
   not a goal.
3. DDL generation MUST be covered by golden-fixture tests and MUST be deterministic (same
   input → byte-identical output).
4. Every API and event MUST have contract tests.
5. Every user journey in a spec MUST have an end-to-end test.
6. Security-relevant features MUST include negative tests (cross-project access, injection,
   timeouts, isolation).
7. A PR MUST NOT merge unless formatting, linting, type checks, tests, contract checks, and
   scans pass.
8. No claim of performance, security, or test success without recorded evidence.

### VI. Coding Standards

1. **TypeScript:** `strict` mode, ESLint + Prettier, no `any` without justification comment.
2. **C# / .NET:** nullable reference types enabled, analyzers with warnings-as-errors, clean
   architecture layers (`Domain → Application → Infrastructure → Api`); dependencies point
   inward only.
3. **Python:** Ruff (lint + format), mypy `--strict`, Pydantic v2 for all boundary models.
4. Commits follow Conventional Commits. Branches follow `NNN-feature-name` (Spec Kit) or
   `fix/…`, `chore/…`.
5. Public functions and API endpoints MUST be documented. Comments explain *why*, not *what*.

### VII. Observability & Operability

1. Every service MUST expose `/health/live` and `/health/ready`.
2. Logs MUST be structured JSON and include `correlationId`; secrets and personal data MUST be
   redacted.
3. Every service MUST emit OpenTelemetry traces and metrics.
4. Every service MUST document its environment variables and migration commands in its README.
5. *Scope.* In this article, a **service** is a component with business logic or an API (the API
   gateway, the domain services, the schema engine, and the sandbox orchestrator and workers).
   Edge components that only serve static files MUST meet items 1 and 2. They are exempt from
   item 3 until the stack has a telemetry collector; the feature that adds the collector MUST
   bring them under item 3.

### VIII. User Experience & Accessibility

1. UI MUST meet WCAG 2.2 AA.
2. Every essential canvas action (create table, add column, create relationship, move/select)
   MUST have a keyboard or non-drag alternative.
3. UI follows the SchemaForge design tokens in `packages/design-tokens`; no hard-coded colors
   in components.
4. The UI MUST NOT display a relationship cardinality that contradicts the actual constraints.

### IX. Simplicity

1. No new infrastructure component (orchestrators, brokers, databases, Kubernetes) without an
   ADR justifying it.
2. Prefer one well-understood solution over several partial ones. Build vertical slices before
   horizontal breadth.

### X. Definition of Done

A task or feature is done only when:

1. Its acceptance criteria pass, with evidence linked in the PR.
2. Contracts are updated and contract tests pass.
3. Unit and integration tests cover critical paths.
4. Security and authorization have been reviewed.
5. Logs and errors are actionable.
6. Documentation is updated.
7. It runs in the local Docker Compose environment.

## Governance

- This constitution supersedes conflicting practices, plans, or agent instructions.
- Amendments require: a PR changing this file, an ADR explaining the change, and approval from
  the project owner.
- Versioning: MAJOR for removed/redefined principles, MINOR for new principles, PATCH for
  clarifications.
- `/speckit-analyze` and code review MUST check compliance with this constitution.
- Project owner: Om Dhamane.

**Version**: 1.0.2 | **Ratified**: 2026-11-05 | **Last Amended**: 2026-11-06
