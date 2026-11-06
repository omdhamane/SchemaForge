# Data Model: Local Docker Compose Stack (first slice)

This feature stores no user data. Its "entities" are configuration artifacts; this document lists
their fields, rules and relationships. Formats are in [contracts/](contracts/).

## Security policy (source)

`apps/web/security/policy.json`, see [security-policy-source.md](contracts/security-policy-source.md).

| Field                   | Type                               | Rules                                                                                     |
| ----------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------- |
| `contentSecurityPolicy` | ordered map: directive → sources[] | Non-empty; directive names lowercase; no `'unsafe-inline'`/`'unsafe-eval'`; order kept    |
| `headerOnlyDirectives`  | string[]                           | Each must be a key of `contentSecurityPolicy`                                              |
| `headers`               | map: header name → value           | Must include the five FR-007 headers; must not include `Content-Security-Policy` (derived) or `Server` |

**Derived forms**: meta CSP, header CSP, the full header set, and the Caddy snippet. They are
computed, never stored by hand.

## Web image

| Field            | Value / rule                                                                   |
| ---------------- | ------------------------------------------------------------------------------ |
| Base images      | `node:<version>-alpine@sha256:<digest>` (build), `caddy:<version>-alpine@sha256:<digest>` (runtime); tag and digest both present (FR-019) |
| Inputs           | Root `pnpm-lock.yaml` (frozen), workspace manifests, `apps/web`, `packages/contracts`, `packages/design-tokens` |
| Contents         | `/srv`: the editor build; `/etc/caddy/Caddyfile` and `security-headers.caddy`; no Node, no build tools |
| Runtime user     | `10001:10001`                                                                   |
| Identity         | Same commit ⇒ identical `/srv` file checksums (SC-008)                          |

## Web service (Compose)

Fields and values in [compose-stack.md](contracts/compose-stack.md#web-this-feature).

**Health states** (Docker health status, driven by `GET /health/ready`):

```text
starting ──(first success within start period + retries)──▶ healthy
healthy  ──(3 consecutive failures, ~30 s)──────────────────▶ unhealthy
unhealthy ─(next success)──────────────────────────────────▶ healthy
```

`restart: unless-stopped` restarts the container if the process exits (crash). Docker does not
restart a container just because it is `unhealthy`; for this slice, the process exiting is the
recovery trigger (spec edge case "process crashes or hangs": a hang shows as `unhealthy` and is
visible in `docker compose ps`).

## Network

| Name       | `internal` flag | Members (this feature) | Allowed later members                              |
| ---------- | --------------- | ---------------------- | -------------------------------------------------- |
| `edge`     | false           | `web`                  | Browser-facing containers, the API gateway          |
| `internal` | true            | none                   | Backend services, their stores, the gateway         |
| `sandbox`  | true            | none                   | Disposable SQL workers only                         |

**Invariants**: `internal` and `sandbox` have no outside access; no container is on both
`sandbox` and `internal`; published ports bind `127.0.0.1` only.

## Settings

| Name          | Default | Rule                                         |
| ------------- | ------- | -------------------------------------------- |
| `SF_WEB_PORT` | `8080`  | Integer 1024–65535; documented in `.env.example` |

## Vulnerability exception

`.trivyignore.yaml` entries:

| Field          | Rule                                         |
| -------------- | -------------------------------------------- |
| `id`           | CVE or GHSA identifier                       |
| `statement`    | Why it is accepted (required by review)      |
| `expired_at`   | Date; after it the finding fails the build again |

Empty at the start of this feature (the baseline has 0 findings; research R8).

## Evidence

| Artifact                      | Produced by           | Linked from                                         |
| ----------------------------- | --------------------- | --------------------------------------------------- |
| Trivy report (table + SARIF)  | `container` CI job    | Feature 001 DoD (Compose item), this feature's DoD  |
| Playwright report (container) | `container` CI job    | same                                                |
| Reproducibility checksums     | `container` CI job    | same                                                |
| Network verification output   | `container` CI job    | same                                                |
