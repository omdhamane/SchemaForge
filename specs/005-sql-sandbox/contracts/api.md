# Contract: HTTP behaviour of the sandbox API

The schema is [sandbox.v1.yaml](sandbox.v1.yaml). This file states what a schema can't express;
each rule is a contract or integration test (V.4).

## 1. Who checks what

| Check | Gateway | Orchestrator |
|---|---|---|
| Path in the route table, else 404 `NOT_FOUND` | ✅ | ✅ |
| Body ≤ 1 KiB on POST (413 `REQUEST_TOO_LARGE`), `Content-Type: application/json` (415 `UNSUPPORTED_MEDIA_TYPE`) | ✅ | ✅ |
| `Origin` equals the request's origin, when present (403 `ORIGIN_REFUSED`) | ✅ | — |
| Rate limit per client: 30 POST `sandbox-runs` per minute, setting `SF_SANDBOX_RATE_LIMIT_PER_MINUTE` (429 `RATE_LIMITED`) | ✅ | — |
| Orchestrator unreachable or slow (as for every 004 upstream) | 503 `SERVICE_UNAVAILABLE` / 504 `UPSTREAM_TIMEOUT` | — |
| Service credential (per caller, ADR-0014) | sets the gateway's; removes any sent by the client | ✅ every non-health request (401 `SERVICE_UNAUTHORIZED`) |
| User token: ES256 only, `iss` `schemaforge-identity`, `aud` `schemaforge-api`, `exp` with 30 s skew, keys from `/run/sf-keys/jwks.json` (volume `identity-public-keys`, re-read at most every `SF_JWKS_RELOAD_SECONDS`, default 5) — as 004's `userAuth.ts` and `UserAuthentication.cs` | ✅ | ✅ again (IV.1) |
| Quotas and queue depth | — | ✅ (Redis, R7) |
| Project ownership | — | via project-service with the user's token (R9) |
| Run ownership | — | ✅ every run read and cancel |

## 2. Order of checks for `POST …/sandbox-runs` (FR-033)

1. Service credential, user token.
2. Body: an object with at most the property `revision` (null or an integer ≥ 1). Any other
   property (`sql`, `script`, `document`, …), a duplicate key, or a wrong type gives 422
   `VALIDATION_FAILED` (the 004 code for request validation), and nothing else happens (SC-005).
3. Malformed `projectId` gives 404 `PROJECT_NOT_FOUND`. The body is identical to an unknown or
   another user's project, apart from `correlationId` (FR-002).
4. Quota reservation:
   - 429 `RUN_QUOTA` with `Retry-After`; the message is "You already have a run in progress"
     (FR-030) or "You can start another run in N minutes" (FR-031);
   - 503 `SANDBOX_BUSY` with `Retry-After: 60` and "The sandbox is busy. Try again in a few
     minutes." (FR-032).
5. Project at project-service:
   - 404 from project-service → 404 `PROJECT_NOT_FOUND`;
   - archived → 409 `PROJECT_ARCHIVED` (FR-006).
6. Revision document:
   - an unknown revision → 404 `REVISION_NOT_FOUND`;
   - an unknown revision of another user's project is still 404 `PROJECT_NOT_FOUND`, because step
     5 refused it first.
7. Engine `POST /api/v1/generate-sql` with the stored document bytes:
   - 200 `{ sql, warnings }`: `sql` is the script (byte for byte) and `warnings` are kept with the
     run;
   - 422 `MODEL_INVALID` → 422 `MODEL_INVALID` with the engine's `issues` (FR-004);
   - 422 `DOCUMENT_REFUSED` should not happen for a document project-service accepted; it is logged
     as `sandbox_document_refused` and answered 500 `INTERNAL_ERROR`.
8. Store and publish (publisher confirm). A broker reject → 503 `SANDBOX_BUSY`.

If project-service, the engine, Redis or RabbitMQ is unreachable or times out (5 s each), the
answer is 503 `SANDBOX_UNAVAILABLE` with "The sandbox can't prepare this run right now. Try again
later." From step 5 on, every refusal releases the reservation.

Success is 202 with the `Run` and `Location: …/sandbox-runs/{id}`.

## 3. Reads and cancel

- `runId` is looked up with the token's `sub` and the path's `projectId`. If the run doesn't
  exist, belongs to someone else, belongs to another project, or the ID is malformed, the answer
  is 404 `RUN_NOT_FOUND`, identical in every case.
- If the run is expired and the tombstone's owner is the caller, the answer is 410 `RUN_EXPIRED`
  ("This run has expired"); for anyone else it is 404 `RUN_NOT_FOUND` (FR-024).
- `GET …/sandbox-runs` first checks the project at project-service with the user's token, as in §2
  step 5. A project the caller doesn't own, an unknown one and a malformed ID all give 404
  `PROJECT_NOT_FOUND`, identical to 004 (FR-002). Otherwise it lists the caller's unexpired runs of
  that project, newest first, at most 100. Archived projects are listed too (US5 AS3).
- `GET …/{runId}` includes `log`, and `result` only when the status is `succeeded`.
- `POST …/{runId}/cancel` on a finished run returns 200 with the run unchanged.

## 4. Headers and caching

Every response has `Cache-Control: no-store` and `X-Request-ID`. Polling sends `If-None-Match`;
the orchestrator returns 304 when the run's `ETag` (status + finishedAt) is unchanged, so 1-second
polling stays cheap (R14).

## 5. Logs (FR-044, VII.2)

One JSON line per request with:

- `correlationId`, `runId`, `projectId` and `revision`;
- `scriptSha256` and `scriptBytes`;
- the outcome code and the calling service.

The `ownerId` is logged as the UUID, as project-service does in 004 (`project_access_refused`); it
is a pseudonymous identifier, never the email. The script, the document, tokens and credentials are
never logged. Refusals of another user's project log `sandbox_access_refused`.
