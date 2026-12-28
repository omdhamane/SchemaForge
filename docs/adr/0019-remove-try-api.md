# ADR-0019: Remove Try API

- **Status**: Accepted
- **Date**: 2026-12-29
- **Feature**: `specs/013-try-api` (removed)
- **Supersedes**: ADR-0017 (Sandbox API sessions)

## Context

Try API (feature 013, ADR-0017) let a signed-in user call generated REST endpoints against a
short-lived sandbox copy of a saved schema. The owner decided to take it out of the platform. The
SQL Worksheet (feature 018, ADR-0018) was built on the same session plumbing, so the removal must
leave that plumbing in place.

## Decision

1. **Removed:** the "Try API…" menu item, its command and dialog, and the web client code for it;
   the gateway's `/api/v1/projects/{projectId}/api-sessions*` routes and their per-client limit;
   the orchestrator's API-session endpoints, use cases, store, quotas and settings
   (`SF_SANDBOX_API_*`), the OpenAPI document builder and the API-session reaper; the worker's
   API runner and its API-session messages; the API-session paths and schemas in
   `sandbox.v1.yaml` (OpenAPI, now 2.0.0) and the five `api-*` messages in `sandbox.v1.yaml`
   (AsyncAPI, now 2.0.0); and the tests of all of these.
2. **Kept, unchanged and not renamed,** because the worksheet, Run in sandbox or the data editor
   use them: the `sandbox.api` exchange with its start and per-worker queues, the worker's
   `ApiConsumer` (now for worksheet messages only), the orchestrator's `RabbitMqApiBroker`,
   `BrokerOutcome`, `ApiEndReason`, `ApiSessions.Sha256`, `ApiSessionLimits.MaxLifetime` and
   `ApiSessionReaper.Interval`, the gateway's longer-timeout orchestrator upstream, session
   provisioning, the read-only role, the sweeper and the worksheet quotas.
3. **Project deletion** still ends the caller's worksheet sessions and deletes or cancels their
   runs before the project goes (feature 015).

## Consequences

- Clients of the removed `api-sessions` paths get 404 from the gateway.
- ADR-0017 stays as a record of the removed feature. ADR-0012's isolation rules are unchanged.
- Some kept names still say "Api"; they are kept so that nothing else changes.
