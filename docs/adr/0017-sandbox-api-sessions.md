# ADR-0017: Sandbox API sessions (Try API)

- **Status**: Accepted
- **Date**: 2026-12-20
- **Feature**: `specs/013-try-api`
- **Expands**: Constitution IV.6 and ADR-0012 decision 4 (what the sandbox accepts)

## Context

"Try API" lets a signed-in user call generated REST endpoints against a short-lived copy of a saved
schema and its sample rows. Until now the sandbox accepted only one input: an engine-generated
script run once and dropped (ADR-0012, ADR-0016). An API session keeps a run database alive for a
while and executes statements against it on request, so it needs its own decision.

## Decision

1. **Structured requests only.** A call is a method, a table name, an optional primary key, query
   pairs and an optional JSON body. No SQL, expression or code from the user is accepted. Unknown
   tables, columns, operators and malformed values are refused before any SQL is built.
2. **Parameterized SQL built by SchemaForge.** The API runner lives inside `sandbox-worker`. It
   builds statements from the introspected catalog of the session's own database: identifiers come
   from the catalog and are quoted, values are bound as text parameters and converted with
   `json_populate_record(NULL::table, $n::json)`, and rows come back as `row_to_json(...)::text`.
3. **Same database, same role, same isolation.** The session database is provisioned exactly like
   a run (ADR-0012): its own database and `run_<sessionId>` role, `CONNECTION LIMIT 1`, no network
   egress, on the tmpfs-backed `sandbox-db`. The script is the same engine output as a run.
4. **Lifetime.** A session lives at most 15 minutes from start (absolute, not idle). It is torn
   down when the user ends it or closes the editor, when the worker's reaper (every 15 s) or the
   orchestrator's reaper (every 30 s) finds it expired, and by the existing sweeper when a worker
   restarts.
5. **Limits.** 5 s statement timeout; 64 KB request body; 256 KB response; at most 100 rows per
   page (default 25) and offset ≤ 10,000; 1 active session per user and 10 starts per hour; 120
   calls per minute per user; at most 20 sessions per worker.
6. **Broker topology.** The orchestrator starts sessions through the `sandbox.api` exchange (key
   `start`, quorum queue `sandbox.api.start`) and sends calls to the owning worker's exclusive queue
   `sandbox.api.worker-<id>`, using RabbitMQ direct reply-to. The worker gains write access to
   `amq.default` only to answer on reply-to queues; every message carries a validated `user-id` and
   is checked against its JSON Schema.

## Why ADR-0012 stays true

- The isolation, networks and disposability are unchanged; only the database lives longer, and
  never more than 15 minutes.
- Statements still come from SchemaForge, never from the user: the DDL from the engine, the
  per-request SQL from the runner with bound parameters.
- The run role owns only its database, so the runner needs no new privilege.

## Alternatives considered

| Option | Why not |
|---|---|
| A separate API runner container | One more hardened service and network path for no isolation gain; the worker already holds the only route to `sandbox-db` |
| Letting PostgREST or similar serve the database | Accepts a query language from the user and adds a third-party server to the sandbox network |
| An idle timeout instead of an absolute lifetime | A busy session could live forever and hold sandbox capacity |
| Asynchronous start with polling | More states and messages; a start takes seconds, so a synchronous reply is simpler |

## Consequences

- `sandbox-db` holds up to 20 extra databases per worker for up to 15 minutes each.
- The RabbitMQ definitions gain an exchange, a queue and worker permissions for per-worker queues.
- Authentication on the generated API, custom endpoints, user code and real databases remain out
  of scope; any of them needs another ADR.
