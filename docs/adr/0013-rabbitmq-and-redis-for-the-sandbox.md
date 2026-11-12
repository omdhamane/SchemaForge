# ADR-0013: RabbitMQ for sandbox jobs and Redis for quotas and short-lived results

- **Status**: Accepted
- **Date**: 2026-11-12
- **Feature**: `specs/005-sql-sandbox` (FR-018, FR-024, FR-030 – FR-034, FR-041, FR-042; research R6, R7, R16)
- **Deciders**: Project owner (Om Dhamane)
- **Approved**: 2026-11-12 by Om Dhamane (project owner), after the implementation results
- **Constitution**: IX.1 (no new infrastructure without an ADR), III.2 and III.5 (events), IV.1, II.1

## Context

Sandbox runs are slow compared with a request: seconds, not milliseconds. They must be queued,
bounded, executed by a component that can't reach application services, and their results kept
for 24 hours. Users need per-user quotas and the sandbox needs backpressure. The executor must not
share a network with the application or its state (ADR-0012).

## Decision

1. **RabbitMQ 4** (`rabbitmq:4-alpine`, pinned by digest) is the job queue between the
   orchestrator and the worker, on its own internal network `sandbox-queue`:
   - one quorum queue `sandbox.runs`: max length 50 with `reject-publish`, TTL 5 minutes,
     dead-lettering to `sandbox.runs.expired`;
   - an events queue and a control fanout;
   - two users with least-privilege permissions;
   - publisher confirms;
   - consumers check the broker-verified `user-id`.

   No management plugin and no published port.
2. **Redis 8** (`redis:8-alpine`, pinned by digest) is the orchestrator's own store, on its own
   internal network `sandbox-state` that only the orchestrator joins. It holds:
   - quota counters: an atomic Lua check-and-reserve;
   - the queue-depth view;
   - run records, scripts, logs and results, with TTLs (24 h after finishing; a 7-day tombstone);
   - no persistence, an ACL user per start, and the default user disabled.
3. Message contracts are AsyncAPI 3.0 with JSON Schemas in `packages/contracts/asyncapi/`, with
   the III.5 envelope. Consumers are idempotent.

## Alternatives considered

| Option | Why not |
|---|---|
| Redis Streams as the queue too | One component fewer. But the worker would need Redis access, which puts run state next to the executor, and there is no broker-verified sender identity |
| A PostgreSQL database for the orchestrator (runs, quotas) with a polling worker | The worker would need a route to a database of the application side; no atomic sliding window; needs a migrator and an expiry sweeper |
| In-memory state in the orchestrator | Lost on restart; no atomicity across instances; no queue for an isolated worker |
| Valkey 8 instead of Redis 8 | Protocol-compatible and BSD-licensed. Redis 8 is chosen because the brief names it; switching is a one-line image change if Redis's AGPLv3 / dual licensing ever matters |
| Kafka or NATS | Heavier or less familiar for a bounded work queue with per-message acks and dead-lettering |

## Consequences

- Two more images to pin, scan and update (Dependabot digests).
- Run history is lost when Redis restarts. That is accepted: results are short-lived and can be
  regenerated (spec Assumptions).
- The queue's limits are a second line behind the Redis quota check; a broker reject is reported as
  `SANDBOX_BUSY`, never dropped silently.
- Both services' clients (`RabbitMQ.Client` 7, `StackExchange.Redis` 2) enter the orchestrator's
  and the worker's lock files and are scanned by OSV.
