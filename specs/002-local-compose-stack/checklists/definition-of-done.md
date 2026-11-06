# Definition of Done: Local Docker Compose Stack (first slice)

**Feature**: `specs/002-local-compose-stack` · **Constitution**: Article X (v1.0.2)

> Started in Phase 4 to record evidence as it is produced. T046 completes this checklist with items
> X.1 – X.7 and the CI evidence links.

## Evidence log

### T031 — policy drift is detected (SC-004)

Run 2026-11-06 on the primary Windows machine (Docker Desktop 4.98, stack on `127.0.0.1:8090`).
One deliberate mismatch per place the policy is sent; every edit was reverted afterwards (files
compared byte for byte with copies taken before the test).

| #   | Mismatch                                                                                                | Caught by                                     | Result                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | `Referrer-Policy` changed in `apps/web/security/policy.json`, container not rebuilt                      | `security-headers.spec.ts` (container)        | [x] Failed, naming the header and path: `Referrer-Policy on /` (expected `same-origin`, got `no-referrer`) |
| 2a  | Generated `security-headers.caddy` hand-edited in a scratch image (`X-Frame-Options "SAMEORIGIN"`)      | `security-headers.spec.ts` (scratch container on 8091) | [x] Failed: `X-Frame-Options on /health/live` and `on /` (expected `DENY`)            |
| 2b  | `import security_headers` removed from `handle_errors` in `apps/web/deploy/Caddyfile`                   | `policy.test.ts` (T024)                       | [x] Failed: "handle_errors does not import security_headers"                              |
| 3   | Meta policy hard-coded in `apps/web/vite.config.ts` (`default-src *`)                                   | `csp.spec.ts` (T023, preview)                 | [x] Failed                                                                                |

Note: the task text expected step 2 (a hand-edited snippet) to fail T024's unit test. The unit test
checks the Caddyfile imports and renders the snippet from source, so a hand-edited snippet inside
an image is caught by the container header spec instead (2a); a removed import is caught by T024
(2b). `policy.test.ts` also contains an automated negative test for removed imports.

### T032 — not reachable from other machines (SC-005)

Run 2026-11-06 on the primary Windows machine, stack published on port 8090.

- [x] **Automated check on this machine**: connections to the machine's own network addresses
      failed: `192.168.1.4:8090` (LAN) and `172.28.144.1:8090` (WSL virtual adapter) were not
      reachable, while `127.0.0.1:8090` was. Windows lists a single listener on
      `127.0.0.1:8090`. `infra/compose/verify-stack.mjs` confirms the container's port is
      published on `127.0.0.1` only.
- [ ] **From another device on the same network** (manual): open `http://192.168.1.4:8090` from a
      phone or another computer and confirm the connection is refused or times out. Pending: needs
      a second device.
