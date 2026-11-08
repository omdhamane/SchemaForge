# ADR-0007: Per-start service identity between the API gateway and the schema engine

- **Status**: Accepted
- **Date**: 2026-11-08
- **Feature**: `specs/003-schema-engine` (FR-044, SC-007; Clarifications Q1)
- **Deciders**: Project owner (Om Dhamane)
- **Approved**: 2026-11-08 by Om Dhamane (project owner), after the implementation results
- **Constitution**: IV.1 (zero trust between services), IV.7 (no committed secrets), I.4

## Context

Constitution IV.1 requires every internal call to carry an authenticated service identity and
every service to do its own authorization. Feature 003 adds the first internal call: the API
gateway calls the schema engine over the `internal` network.

Two constraints rule out the usual answers for the local stack:

- Feature 002 FR-022: the stack must start with no `.env` file and no secret. A shared secret in
  `compose.yaml` or `.env.example` would be a committed credential (IV.7).
- The engine must reject callers other than the gateway, even ones on the `internal` network
  (spec edge case "request without the gateway's service identity").

## Decision

The **engine generates a credential at every start** and shares it with the gateway through a
named Docker volume that only these two services mount.

| Item | Value |
|---|---|
| Value | 32 random bytes from `secrets.token_bytes`, base64url without padding (43 characters) |
| Written by | the engine, at process start, before it reports ready |
| Location | `/run/sf-identity/token` on the named volume `service-identity` |
| Write method | umask `0337`, temporary file in the same directory, then rename over `token` (atomic) |
| Ownership | `10001:10001`, mode `0440`; the engine image creates `/run/sf-identity` as `10001:10001`, `0750`, so a new volume inherits that ownership |
| Engine mount | read-write |
| Gateway mount | read-only; the gateway runs as the same uid/gid |
| Transport | `Authorization: Bearer <token>` on every gateway → engine call |
| Check | constant-time comparison (`hmac.compare_digest`); missing, malformed and wrong tokens get the same `401 UNAUTHENTICATED` body |
| Rotation | every engine start overwrites the token, so a token from an earlier start is rejected; the gateway re-reads the file once after a 401 and retries once |
| Never | logged, put in an environment variable, a Compose secret, telemetry, an error message or a committed file |

The engine's only authorization rule in this feature is "the caller is the gateway"; there are no
users or projects yet (IV.2 applies when they arrive).

## Measured during planning (research R8)

Two non-root containers with read-only root filesystems and all capabilities dropped: the writer
produced a new token on each start; the file was `-r--r----- 10001 10001`; a read-only mount by
uid 10001 could read it; a container running as uid 20002 got "Permission denied".

## Measured results (implementation, 2026-11-08)

Recorded in `specs/003-schema-engine/checklists/quickstart-run.md` (`verify-stack.mjs`).

- In the Compose stack the token file is `0440`, owned by `10001:10001`; a container on `internal`
  without the token or with a wrong one gets 401, with the current one 200.
- `docker compose restart schema-engine` writes a new token; the previous one gets 401, and the
  gateway still succeeds: its first call gets 401, it re-reads the file and the retry gets 200 (also
  visible as two engine spans in one trace).
- The stack starts without a `.env` file; nothing in the repository holds a token.
- Windows (development only): replacing the read-only token file needs a short retry because a
  file scanner can hold the new file for a moment; the Linux container never takes that path.

## Alternatives considered

| Option | Why not |
|---|---|
| Fixed development token in `compose.yaml` | A committed, secret-looking value; never rotates |
| Token in `.env` supplied by the developer | Breaks "starts without `.env`" (feature 002 FR-022) |
| Init container writing the token | One more container; tmpfs volumes don't survive a finished init container, so the token would land on disk anyway |
| mTLS with a local CA | Key material to generate and distribute; disproportionate for a single-machine stack. Revisit when services run on more than one host |
| HMAC-signed requests | Protects against replay on a shared network; more code. Revisit with remote deployment |

## Consequences

- The stack stays secret-free; `docker compose down -v` removes the only copy of the token, and the
  next start writes a new one.
- Anything else on `internal` that wants to call the engine must be given the volume explicitly,
  which makes such access visible in `compose.yaml` review.
- A bearer token on a plain-HTTP internal network can be read by a process that can sniff that
  network. On a developer machine that already requires host access; production deployment needs
  a stronger mechanism (mTLS or a workload identity), recorded in a later ADR.
- `verify-stack.mjs` checks that a probe on `internal` without the token, or with an old one, gets
  401 (SC-007).
