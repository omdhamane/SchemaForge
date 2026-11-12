# Data Model: Safe SQL Sandbox (MVP 2)

The sandbox stores nothing durable. Run state lives in the orchestrator's Redis with TTLs (research
R7). Run databases and roles live in `sandbox-db` for the length of one run (R2). Nothing is written
to the identity or project databases.

## 1. Sandbox run (orchestrator)

| Field | Type | Rules |
|---|---|---|
| `id` | UUID v7 | Created by the orchestrator. The only run identifier anyone sees. |
| `ownerId` | UUID | The token's `sub` at creation; never from the request (FR-002). |
| `projectId` | UUID | From the path; ownership confirmed by project-service (R9). |
| `revision` | int ≥ 1 | The requested or latest revision at creation; fixed for the run. |
| `status` | enum | `queued`, `running`, `succeeded`, `failed`, `timedOut`, `cancelled` (§3). |
| `failureCode` | enum? | Set when failed or timed out: `SQL_ERROR`, `TIME_LIMIT`, `DISK_LIMIT`, `SIZE_LIMIT`, `MEMORY_LIMIT`, `SCRIPT_MISMATCH`, `WORKER_STOPPED`, `QUEUE_EXPIRED`. |
| `limitReached` | string? | Human-readable limit, for example "30 seconds". |
| `scriptSha256` | hex(64) | Of the exact generated script (FR-005). |
| `scriptBytes` | int | ≤ 10 MiB (engine output limit). |
| `warnings` | Issue[] | Engine warnings at generation (FR-004), same shape as `generate-sql`. |
| `queuedAt`, `startedAt?`, `finishedAt?` | RFC 3339 UTC | Set by the orchestrator from events, in that order. |
| `expiresAt` | RFC 3339 UTC | `finishedAt` + 24 h (FR-024); a 1 h safety TTL while unfinished. |
| `correlationId` | string | Of the creating request; carried by every message. |

### Derived for display

`queuePosition` is computed at read time: the number of the user's run ahead in the queue, from
the waiting set. `durationMs` = `finishedAt` − `startedAt`.

## 2. Run script, log and result

- **Script**: the engine's text, byte-for-byte; same TTL as the run (FR-024a).
- **Log**: an ordered list of entries `{ at, kind, message, detail?, hint?, sqlState?, line?,
  column? }`, where `kind` is `timeline`, `notice` or `error`. It holds at most 64 KiB serialized;
  when it is cut, the last entry is `{ kind: "timeline", message: "Log truncated at 64 KiB" }`
  (FR-022).
- **Result** (succeeded runs only, FR-021), ordered by schema, table and name:

```text
RunResult
└── tables[]: { schema, name,
      columns[]: { name, position, type, nullable, default?, identity? ("always" | "byDefault") },
      constraints[]: { name, kind ("primaryKey" | "unique" | "foreignKey" | "check"),
                       columns[], references?: { table, columns[], onDelete, onUpdate },
                       definition },
      indexes[]: { name, columns[], unique, method } }
```

Every string in the log and the result has passed the sanitizer
([contracts/execution.md §5](contracts/execution.md)). The result is capped at 2 MiB.

## 3. Status transitions

```text
            ┌──────────── cancel ───────────┐
            │                               ▼
request ─► queued ──► running ──► succeeded | failed | timedOut | cancelled
            │                               ▲
            └─ queue TTL (5 min) ─► failed (QUEUE_EXPIRED)
```

- Only these transitions are allowed. They are applied by one Lua compare-and-set on `status`, so
  duplicate, late or out-of-order events change nothing (III.5).
- Finished states are final. A finished run's quota slot is released at the transition.
- A `RunStarted` event for a run that is no longer `queued` (for example cancelled) makes the
  orchestrator publish `RunCancelRequested` again. The worker stops and reports `cancelled`, which
  the CAS ignores, because the run is already final.

## 4. Quota counters (FR-030 – FR-032)

| Key | Type | Meaning |
|---|---|---|
| `sbx:user:{ownerId}:active` | set of run IDs | Unfinished runs (limit 1). |
| `sbx:user:{ownerId}:started` | sorted set (score = queuedAt ms) | Runs queued in the last hour (limit 20); trimmed by the script. |
| `sbx:queue:waiting` | sorted set (score = queuedAt ms) | Queued, not yet running (limit 50); also gives positions. |

The Lua `reserve` script trims, checks and adds in one step. It returns `ok`, `user_active`,
`user_hourly <retryAfterSeconds>` or `busy`. `release` removes a run from `active` and `waiting`
(on refusal after reservation, on start, and on finish).

## 5. Redis keys

| Key | Value | TTL |
|---|---|---|
| `sbx:run:{id}` | hash of §1 | 1 h while unfinished; 24 h after finishing |
| `sbx:run:{id}:script` | string | as the run |
| `sbx:run:{id}:log` | JSON | as the run |
| `sbx:run:{id}:result` | JSON | as the run |
| `sbx:project:{ownerId}:{projectId}` | sorted set of run IDs (score = queuedAt) | 25 h, refreshed on each new run; expired members trimmed on read |
| `sbx:tomb:{id}` | `ownerId` | 7 days (answers "expired" to the owner, FR-024) |

## 6. Run database and role (worker, `sandbox-db`)

| Object | Name | Lifetime | Rules |
|---|---|---|---|
| Role | `run_<id without dashes>` | one run | `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 1`; random 32-byte password held in worker memory only; role defaults `statement_timeout 30s`, `transaction_timeout 35s`, `lock_timeout 5s`, `temp_file_limit 256MB`, `work_mem 16MB` |
| Database | same name | one run | owner `sandbox_admin`; `CONNECT, TEMPORARY` for the run role only; `USAGE, CREATE` on `public` for the run role only |

They are dropped in `finally` after every run, and by the sweeper (R10) for anything a crash left.

## 7. Messages

Defined in [contracts/sandbox-events.v1.yaml](contracts/sandbox-events.v1.yaml):

- `RunRequested`: orchestrator → worker; carries the script and its fingerprint.
- `RunStarted` and `RunFinished`: worker → orchestrator; `RunFinished` carries status, failure,
  log and result.
- `RunCancelRequested`: orchestrator → workers.

All share the envelope `eventId`, `eventType`, `eventVersion`, `occurredAt`, `correlationId`,
`projectId` and `idempotencyKey`.
