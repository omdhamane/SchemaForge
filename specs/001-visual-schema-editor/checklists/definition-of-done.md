# Definition of Done: Visual Database Modeling Editor (MVP 1)

**Task**: T106 · **Constitution**: Article X (v1.0.0), including the temporary Docker amendment ·
**Feature**: `specs/001-visual-schema-editor` · **Updated**: 2026-11-06

Evidence is produced locally by the commands below and, once the PR is open, by the CI run
(`.github/workflows/ci.yml`). Link the CI run's artifacts in the PR description (Constitution V.8,
X.1).

## Article X items

- [x] **X.1 Acceptance criteria pass, with evidence linked in the PR.** All six user stories have
      passing e2e specs (`apps/web/tests/e2e/us1-…us6-*.spec.ts`), plus `a11y.spec.ts` and
      `csp.spec.ts`: 110 tests in Chromium and Firefox. SC-003 – SC-005 pass on the reference
      laptop (3 of 3 runs). Evidence: [quickstart-run.md](quickstart-run.md).
      PR links still to add: CI run, Playwright report artifact (`playwright-report`), `perf`
      artifact (`perf.json`).
- [x] **X.2 Contracts are updated and contract tests pass.** `canonical-schema.v1`, fixtures (incl.
      `perf/large-100t-1000c.json`), naming rules; `pnpm contracts:check` clean;
      `pnpm --filter contracts test` 105 passed; web contract tests (semantic and naming fixtures)
      pass. Evidence: CI `quality` job; [quickstart-run.md](quickstart-run.md).
- [x] **X.3 Unit and integration tests cover critical paths.** 434 web tests; line coverage
      `src/app` 93.6 %, `src/domain` 99.3 % (gate 80 %, Constitution V.2). Evidence: coverage
      summary from `pnpm --filter web test -- --coverage` (`apps/web/coverage/`), CI test job.
- [x] **X.4 Security and authorization have been reviewed.** No authentication in MVP 1 (single
      user, local files, no backend). Reviewed: strict CSP without `unsafe-inline`/`unsafe-eval`
      (`csp.spec.ts`, every overlay, both browsers; [ADR-0002](../../../docs/adr/0002-overlay-scroll-lock-and-csp.md));
      precompiled validator (no runtime code generation); file parsing limits (10 MB, strict UTF-8,
      well-formed Unicode, prototype-pollution keys dropped, version check); no network access, no
      browser storage. `pnpm audit --audit-level high`: no high/critical findings (two low/moderate
      in dev tools only). CI also runs the OSV scanner.
- [x] **X.5 Logs and errors are actionable.** Errors are shown to the user with the cause and what
      was kept, e.g. "Cannot open broken.json" with the reason, refused newer `formatVersion`, and
      "Auto-layout could not finish. Your diagram was not changed." (T091a). Validation issues name
      the object and link to it. No server logs (browser-only feature; Article VII services
      requirements do not apply).
- [x] **X.6 Documentation is updated.** `apps/web/README.md`, `packages/contracts/README.md`,
      `packages/design-tokens/README.md`, ADR-0001 and ADR-0002, spec/plan/contracts under
      `specs/001-visual-schema-editor/`, corrected quickstart scenario 2.
- [x] **X.7 It runs in the local Docker Compose environment (feature 002).** The editor runs in
      the Compose stack (`docker compose up --build -d --wait`, `infra/compose/README.md`); the
      e2e and accessibility suites pass against the container (63/63 Chromium locally; CI
      `container` job green on [PR #2](https://github.com/omdhamane/SchemaForge/pull/2/checks), commit `2e776cd`).

## Tracked items

- [x] **Compose verification pending** (Article X temporary amendment, retired by ADR-0004).
      Cleared 2026-11-08 by feature 002 (FR-025, SC-009): the editor runs in the local Compose
      environment, and the existing e2e and accessibility suites pass against the container.
      Evidence: the CI `Container (lint, build, scan, reproducibility, e2e against Compose)`
      job passed on [PR #2](https://github.com/omdhamane/SchemaForge/pull/2/checks) (commit `2e776cd`; its uploaded artifacts, `playwright-report-container` and `container-evidence`, are listed on the run page; their presence was not checked), and locally 63/63
      Chromium tests against the container (specs/002-local-compose-stack/checklists/
      definition-of-done.md).
- [x] Manual checks from [quickstart-run.md](quickstart-run.md#still-needs-a-person), run by
      Om Dhamane: native file dialogs (scenario 4), hands-on keyboard-only pass (scenario 6), NVDA
      screen-reader spot check, and SC-001 new-user timing (3 min 40 s). All pass.
- [x] Fit view after auto-layout of about 100 tables showed 71 of 100 at the 10 % minimum zoom
      (FR-060). Resolved by folding tall layers
      ([ADR-0003](../../../docs/adr/0003-fold-tall-layers-after-auto-layout.md)): Fit view shows 100
      of 100, enforced by the perf suite. See [quickstart-run.md](quickstart-run.md#performance-sc-003--sc-005).

## Evidence index

| Evidence                       | Local source                                               | CI artifact / job                  |
| ------------------------------ | ---------------------------------------------------------- | ---------------------------------- |
| Unit coverage summary          | `pnpm --filter web test -- --coverage` → `apps/web/coverage/` | `quality` job log                  |
| Contract results               | `pnpm contracts:check`, `pnpm --filter contracts test`     | `quality` job log                  |
| Playwright report (incl. axe)  | `pnpm --filter web e2e` → `apps/web/playwright-report/`    | `playwright-report` artifact       |
| Performance                    | `pnpm --filter web perf` → `apps/web/test-results/perf.json` | `perf` artifact (report-only)      |
| Performance on reference laptop | [quickstart-run.md](quickstart-run.md#performance-sc-003--sc-005) | –                                  |
| Dependency scans               | `pnpm audit --audit-level high`                            | `security` job (audit + OSV)       |
