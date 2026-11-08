# ADR-0005: Scope Article VII's OpenTelemetry rule to services (constitution 1.0.2)

- **Status**: Accepted
- **Date**: 2026-11-06
- **Deciders**: Project owner (Om Dhamane)
- **Approved**: 2026-11-06 by Om Dhamane (project owner)
- **Constitution**: Article VII item 3, new item 5; Governance (amendment process)

## Context

Article VII item 3 says every service MUST emit OpenTelemetry traces and metrics. The constitution
does not define "service".

Feature 002 (local Docker Compose stack) adds the first container: a web server that only serves
the editor's static files. The stack has no telemetry collector, so traces and metrics would have
nowhere to go. During clarification the owner chose to exempt this container from item 3 until
the API gateway adds tracing and a collector, and the plan recorded that exemption in a feature
ADR.

`/speckit-analyze` (finding C1) pointed out that an ADR records deviations from a plan
(Article I.4). It cannot set aside a MUST principle; only a constitution amendment can
(Governance). The reasoning was also uneven: the same container was treated as a "service" for
items 1 and 2 but not for item 3.

## Decision

Amend Article VII with item 5 (constitution 1.0.1 → 1.0.2, PATCH):

> *Scope.* In this article, a **service** is a component with business logic or an API (the API
> gateway, the domain services, the schema engine, and the sandbox orchestrator and workers).
> Edge components that only serve static files MUST meet items 1 and 2. They are exempt from
> item 3 until the stack has a telemetry collector; the feature that adds the collector MUST bring
> them under item 3.

## Consequences

- Feature 002's web container meets items 1 and 2 (`/health/live`, `/health/ready`; JSON access
  logs with `correlationId`) and is exempt from item 3 by the constitution itself, not by a
  feature ADR.
- The exemption ends automatically: whichever feature adds the telemetry collector (expected with
  the API gateway) must add OpenTelemetry to static edge components too.
- Every component with business logic or an API remains fully under item 3; nothing is weakened
  for them.
- Versioning: PATCH, because it clarifies an existing principle's scope without adding, removing
  or redefining a principle for the components it was written for.
