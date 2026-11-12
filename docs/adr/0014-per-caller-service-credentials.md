# ADR-0014: Per-caller service credentials

- **Status**: Accepted
- **Date**: 2026-11-12
- **Feature**: `specs/005-sql-sandbox` (FR-042; research R8)
- **Amends**: ADR-0007 (per-start service identity) and the service-credential part of ADR-0011's
  Decision (feature 004)
- **Deciders**: Project owner (Om Dhamane)
- **Approved**: 2026-11-12 by Om Dhamane (project owner), after the implementation results
- **Constitution**: IV.1 (every internal call carries an authenticated service identity; each
  service authorizes it), IV.7 (no committed secrets), I.4 (deviations recorded)

## Context

ADR-0007 and ADR-0011 give each callee one per-start token, read only by the API gateway:

- the engine checks `Authorization: Bearer <token>` against `/run/sf-identity/token` (volume
  `service-identity`);
- identity-service and project-service check `X-SF-Service-Token` against `/run/sf-service/token`
  (volumes `identity-service-credential` and `project-service-credential`).

With feature 005, the sandbox orchestrator also calls project-service and the schema engine. If it
reused the gateway's tokens, the callee could not tell which service called. Logs
would mislabel calls, and a compromise of either caller would be indistinguishable.

## Decision

1. A callee writes **one token per allowed caller** at every start: 32 random bytes, base64url,
   at `<caller>/token` under the directory it already uses (`/run/sf-identity/` for the engine,
   `/run/sf-service/` for the .NET services), mode 0400. All these services run as 10001:10001.
   Each caller mounts only its own subpath (Compose `volume.subpath`) at the path it already reads,
   so existing callers' settings don't change.
2. The callee accepts a request if its existing header carries any of its callers' tokens,
   compared in constant time. The header is `Authorization: Bearer` for the engine and
   `X-SF-Service-Token` for the .NET services; this ADR changes neither header.
   The callee records the caller's name for authorization and logs (`caller: gateway` /
   `orchestrator`).
3. Callers allowed in feature 005:

   | Callee | Callers |
   |---|---|
   | project-service | `gateway`, `orchestrator` |
   | schema-engine | `gateway`, `orchestrator` |
   | identity-service | `gateway` |
   | sandbox-orchestrator | `gateway` |

4. A callee may restrict operations per caller. project-service allows `orchestrator` only
   `GET /api/v1/projects/{projectId}` and `GET …/revisions/{number}/document`; every write stays
   gateway-only.
5. The gateway's behaviour toward clients is unchanged: it removes any `X-SF-Service-Token` the
   client sent, and never forwards the client's `Authorization` to the engine.

## Alternatives considered

| Option | Why not |
|---|---|
| Share the gateway's tokens with the orchestrator | No caller identity (IV.1) |
| mTLS with a local CA | Correct, but needs certificate issuance and rotation in every image; much larger than this feature |
| Signed JWT service tokens | Adds a signing key per service and key distribution; per-start random tokens already meet the threat model locally |

## Consequences

- Small changes to the engine (Python), project-service (C#) and the gateway's credential
  loading, each with tests:
  - per-caller acceptance;
  - a swapped token refused;
  - the orchestrator refused on a write.
- verify-stack checks the per-caller files' modes and that each caller mounts only its own
  subpath.
