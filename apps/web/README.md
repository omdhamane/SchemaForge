# SchemaForge web editor (`apps/web`)

A browser-only visual editor for PostgreSQL schemas (feature 001, MVP 1): tables, columns, keys,
unique constraints, indexes and foreign keys on a canvas, with live validation, auto-layout, full
keyboard operation, and save/open to a canonical JSON file
([`canonical-schema.v1`](../../packages/contracts/README.md)). Everything runs in the browser:
there is no backend, no account, and nothing is stored in the browser between sessions.

Specification and design: [`specs/001-visual-schema-editor/`](../../specs/001-visual-schema-editor/).

## Commands

Run from the repository root (`pnpm --filter web <script>`) or from this folder (`pnpm <script>`).

| Command          | What it does                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`       | Builds the design tokens, then starts the Vite dev server (no CSP in dev; see below)                                          |
| `pnpm test`      | Unit, component and contract tests (Vitest, jsdom); `pnpm test --coverage` checks the 80 % gate on `src/domain` and `src/app` |
| `pnpm e2e`       | End-to-end and accessibility tests (Playwright + axe) in Chromium and Firefox against the production build                    |
| `pnpm e2e:container` | The e2e and accessibility suites in Chromium against the Docker container (start it first; see Run in Docker) |
| `pnpm perf`      | Performance suite on the 100-table fixture; writes `test-results/perf.json` (SC-003 – SC-005)                                 |
| `pnpm build`     | Type-checks and builds the production bundle into `dist/`                                                                     |
| `pnpm preview`   | Serves `dist/` on port 4173 with the production security headers from `security/policy.json`                                  |
| `pnpm typecheck` | TypeScript project build without emitting                                                                                     |

First-time setup for the browser tests: `pnpm exec playwright install chromium firefox`.

The perf targets are defined for a developer laptop. In CI the perf job is report-only (it uploads
`perf.json` but does not block merges); the recorded pass/fail evidence is in
[`checklists/quickstart-run.md`](../../specs/001-visual-schema-editor/checklists/quickstart-run.md).

## Configuration

**No environment variables are required** for development, tests or the production build.

### Security policy: one source

The editor's Content-Security-Policy (`script-src 'self'`, `style-src 'self'`, no
`unsafe-inline`, no `unsafe-eval`) and its other security headers (`X-Content-Type-Options`,
`Referrer-Policy`, `X-Frame-Options`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`) are
defined in one file: [`security/policy.json`](security/policy.json). Change them only there.
Everything that sends them derives from it through [`security/policy.ts`](security/policy.ts):

- the production build's `<meta>` tag (without header-only directives such as `frame-ancestors`)
- `pnpm preview`, which sends the full header set
- the Docker container, whose Caddy configuration is generated from it at image build time

Tests compare every place with the source (`tests/unit/security/policy.test.ts`,
`tests/e2e/csp.spec.ts`, `tests/e2e/security-headers.spec.ts`).

Web Workers only honor a policy sent as an HTTP header, not the `<meta>` tag. The Docker
container below sends the headers; any other hosting must send the output of `securityHeaders()`
too. The dev server runs without the policy because Vite injects inline styles for hot reload. See
[ADR-0002](../../docs/adr/0002-overlay-scroll-lock-and-csp.md) for how overlays stay within it.

## Run in Docker

The repository's Compose stack serves a production build of the editor from a hardened container
with the security headers, on `127.0.0.1:8080`:

```bash
docker compose up --build -d --wait
```

Run the end-to-end and accessibility suites against it with `pnpm e2e:container`. Details, port
changes, health, logs and troubleshooting: [`infra/compose/README.md`](../../infra/compose/README.md).

## Supported browsers

| Browser                         | Support                                                                                      |
| ------------------------------- | -------------------------------------------------------------------------------------------- |
| Chrome, Edge (current, desktop) | Full: Save writes back to the same file through the File System Access API                   |
| Firefox (current, desktop)      | Full editing; files use the fallback: **Save downloads** a file, **Open uses a file chooser** |
| Safari (current, desktop)       | Expected to work with the same fallback; not covered by automated tests                      |

With the fallback, every save is a download, so the browser decides the file name and location
(usually the Downloads folder, with a number added if the name exists).

## Known limitations (MVP 1)

- **No undo/redo.** Deletions that affect other objects ask for confirmation first; save often.
- No browser storage: unsaved work is lost when the tab closes (the editor warns before closing).
- Single user, PostgreSQL only, no SQL/DDL export (planned for later features).

## Project layout

```text
src/domain/      Pure model, commands, validation rules, naming, serialization (no React)
src/app/         Editor state (Zustand), command registry, shortcuts, file service, layout client
src/components/  React UI: shell, canvas (React Flow), properties, dialogs, command palette
src/workers/     elkjs auto-layout worker
src/vendor/      Stand-in for react-remove-scroll (ADR-0002)
security/        Security policy source (policy.json) and its derived forms (policy.ts)
deploy/          Caddyfile for the Docker container
Dockerfile       Two-stage image build (Node build, Caddy runtime); see infra/compose/README.md
tests/           unit/, component/, contract/, e2e/, perf/
```
