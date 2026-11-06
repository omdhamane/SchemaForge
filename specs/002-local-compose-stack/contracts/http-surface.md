# Contract: HTTP surface of the `web` container

The editor's web container listens on port 8080 inside the container, published only on
`127.0.0.1:${SF_WEB_PORT:-8080}` (FR-004). Plain HTTP; no TLS (out of scope).

## Endpoints

| Method + path             | Response                                                                                                    | Spec           |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------- |
| `GET /`, `GET /index.html` | 200, the editor page, `text/html; charset=utf-8`, `Cache-Control: no-cache`                                 | FR-003, FR-009 |
| `GET /assets/<hashed>`    | 200, a build asset with its correct content type, `Cache-Control: public, max-age=31536000, immutable`; this includes the layout worker script | FR-009 |
| `GET /health/live`        | 200, `{"status":"ok","service":"schemaforge-web"}`, `application/json`: the server process is running; `service` identifies this container (T021a)                                  | FR-014, VII.1  |
| `GET /health/ready`       | 200, `{"status":"ready"}`, `application/json`, when the editor files are present; otherwise 503, `{"status":"not ready"}` | FR-014, VII.1 |
| Any other path            | 404, a short plain-text body, never the editor page and never a directory listing                           | FR-009         |
| `HEAD` for any path above | Same status and headers, no body                                                                            | —              |

Health responses carry no versions, paths, hostnames or timing details (spec edge case).

## Headers on every response

Every response, including 404s, health responses and the worker script (FR-008), carries:

| Header                         | Value                                                                                                    |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `Content-Security-Policy`      | `contentSecurityPolicy("header")` from [the policy source](security-policy-source.md): today's production policy plus `frame-ancestors 'none'` |
| `X-Content-Type-Options`       | `nosniff`                                                                                                |
| `Referrer-Policy`              | `no-referrer`                                                                                            |
| `X-Frame-Options`              | `DENY`                                                                                                   |
| `Cross-Origin-Opener-Policy`   | `same-origin`                                                                                            |
| `Permissions-Policy`           | `camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()`                       |
| `X-Request-ID`                 | The incoming `X-Request-ID` if it matches `^[A-Za-z0-9._-]{1,64}$`, otherwise a generated UUID           |

Every response **omits** `Server`, `X-Powered-By` and any other header naming the server software
or version (FR-010).

The exact values come from the policy source; this table is a readable summary. Tests compare
against the source, not against this table.

The local preview server (`pnpm --filter web preview`) sends the same security headers (all rows
except `X-Request-ID`), derived from the same source (FR-007).

## Access log (stdout)

One JSON object per line, per request (FR-015, VII.2):

| Field           | Content                                                   |
| --------------- | --------------------------------------------------------- |
| `ts`            | Unix timestamp (seconds, fractional)                      |
| `level`, `msg`  | `info`, `handled request`                                 |
| `correlationId` | The value sent back in `X-Request-ID`                     |
| `request`       | `method`, `uri` **without the query string**, `proto`, `host`, `remote_ip`, `client_ip` |
| `status`, `size`, `duration` | Response status, bytes and duration in seconds |

The log **never** contains query strings, request or response headers, or bodies.

## Verification

- `apps/web/tests/e2e/security-headers.spec.ts` checks every row above against the policy source.
  It runs against the preview server (existing e2e job) and the container (new `container` job;
  the health and `X-Request-ID` checks run against the container only).
- `infra/compose/verify-stack.mjs` checks the published port is bound to `127.0.0.1` only.
- The access log format is checked by the `container` CI job: it reads `docker compose logs web`
  after the suites run and fails if a line is not JSON, lacks `correlationId`, or contains `?`
  in `request.uri`.
