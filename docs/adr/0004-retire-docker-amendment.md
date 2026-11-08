# ADR-0004: Retire the temporary Docker amendment (constitution 1.0.1)

- **Status**: Accepted
- **Date**: 2026-11-06
- **Deciders**: Project owner (Om Dhamane)
- **Approved**: 2026-11-06 by Om Dhamane (project owner)
- **Constitution**: Article X item 7, Governance (amendment process)

## Context

Constitution 1.0.0 included a temporary amendment to Article X: while Docker was unavailable on
the primary development machine, item X.7 ("it runs in the local Docker Compose environment")
was satisfied by running natively. Each affected feature carried a tracked "Compose verification
pending" item. The amendment said it expires when Docker or an approved alternative is installed,
and that pending items must be cleared before the MVP 1 release.

Docker Desktop 4.98.0 (Engine 29.9.2, Compose v5.6.1, WSL2 backend, cgroup v2) is now installed
and verified on the primary development machine (`docker run --rm hello-world` succeeded on
2026-11-06).

## Decision

1. Remove the temporary amendment from Article X. Version 1.0.0 → **1.0.1** (PATCH: no principle
   is added, removed, or redefined; a time-limited clause reached its stated expiry).
2. From now on, X.7 applies to every feature with no exception.
3. Feature 001 (`specs/001-visual-schema-editor`) was completed natively under the amendment. It
   keeps its tracked "Compose verification pending" item in
   `checklists/definition-of-done.md` until the editor runs in the local Compose stack. That item
   MUST be cleared before the MVP 1 release.
4. The next feature delivers the local Compose stack. Its first service is a `web` container
   (nginx) that serves the production build of the editor and sends the Content-Security-Policy
   and other security headers as HTTP headers. ADR-0001 already requires this header for
   production hosting, because a CSP `<meta>` tag does not cover Web Workers.
5. Infrastructure joins the stack only when a service consumes it (Constitution IX): PostgreSQL
   with identity and projects, RabbitMQ and Redis with the sandbox.

## Consequences

- Until the Compose feature lands, no feature can be marked done under X.7. Feature 001 is
  functionally complete but not "done".
- Docker Desktop is used under Eversana's licence. Rancher Desktop or Podman would also work,
  but Compose behaviour would need re-verifying (record that in a new ADR).
- Docker is still not a sandbox security boundary (Constitution IV.4). Retiring this amendment
  changes nothing about the sandbox isolation requirements.

## Approval

Approved by Om Dhamane (project owner) on 2026-11-06.
