# ADR-0001: Frontend stack, canonical model, and client-side validation for MVP 1

- **Status**: Accepted
- **Date**: 2026-11-05
- **Feature**: `specs/001-visual-schema-editor` (FR-001 – FR-093)
- **Deciders**: Project owner (Om Dhamane)
- **Constitution**: I.4 (deviations recorded as ADR), II.3, III.2 – III.4, IV.3, V.4, IX.1

## Context

Feature 001 delivers a browser-only visual database modeling editor (single user, PostgreSQL only,
no backend, no Docker). The planned architecture (README) assigns validation and DDL generation to
`services/schema-engine` (Python, feature 003), which does not exist yet. The editor still has to
show live validation (FR-070 – FR-073) and save a canonical file that later services consume
(FR-086). Three questions follow:

1. Which frontend stack?
2. Where is the model defined, so that TypeScript and Python agree on it?
3. Where does semantic validation run before the schema engine exists?

## Decision

### 1. Frontend stack (`apps/web`)

React 19 + TypeScript (`strict`) + Vite; React Flow (`@xyflow/react`) for the canvas; Tailwind CSS
v4 + shadcn/ui (Radix primitives) for accessible UI; Zustand for editor state; elkjs in a Web
Worker for auto-layout. Tests use Vitest + Testing Library (unit/component) and Playwright +
axe-core (e2e, accessibility, performance). Tooling: Node.js 24 LTS and pnpm 10 workspaces.

These are libraries, not infrastructure components (Constitution IX.1).

### 2. `canonical-schema.v1` is the single source of the model

- The model is defined **once**, as a JSON Schema (draft 2020-12) at
  `packages/contracts/canonical-schema/v1/canonical-schema.v1.json`.
- TypeScript types and the file validator (Ajv **standalone**, precompiled so no `eval` is needed
  under a strict CSP) are **generated** from it and committed. CI fails if generated code drifts
  from the schema (Constitution III.4).
- Byte-level serialization rules (`contracts/serialization.md`), derived-name rules
  (`contracts/naming.md`), and the semantic rule catalog with stable issue codes
  (`contracts/validation-rules.md`) are part of the contract.

### 3. Semantic validation runs in TypeScript now; Python parity is enforced by shared fixtures

- For MVP 1, live semantic validation runs client-side in `apps/web/src/domain/validation`.
- The Python schema engine (feature 003) MUST produce the same `{ code, targetId }` issue set and
  the same derived names for every fixture in `packages/contracts/fixtures/`, and MUST produce
  byte-identical serialization for every valid fixture.
- What is shared between engines is **fixtures and rules**, not code (Constitution II.3 allows only
  contracts and generated clients to be shared).

## Consequences

**Positive**

- One authoritative model definition; both engines are tested against the same fixtures.
- The editor works offline with immediate feedback, and needs no backend for MVP 1.
- Opened files are validated with the generated validator before use (untrusted input, ASVS L2).

**Negative / risks**

- Two implementations of the semantic rules (TypeScript now, Python later) can drift. Mitigation:
  every rule code must have at least one semantic fixture; both engines run the full fixture suite
  in CI.
- When feature 003 lands, the authoritative validator for DDL generation is the Python engine; the
  TypeScript rules remain the editor's fast-feedback layer and must stay in parity.
- No `Dockerfile` for `apps/web` yet (Article X temporary amendment: "Compose verification
  pending").

## Alternatives considered

| Alternative | Why rejected |
|---|---|
| TypeScript-first model (Zod) exporting JSON Schema | Makes the Python engine a second-class consumer of a TS artifact |
| Runtime Ajv compilation | Requires `unsafe-eval`, which conflicts with the strict CSP |
| Validation only in the Python engine via an API | No backend in MVP 1; would block live feedback |
| Share a validation library between engines (e.g. WASM) | Not allowed by Constitution II.3; heavy for MVP 1 |
| Canvas/WebGL renderer instead of React Flow | Weaker accessibility, more custom work |
