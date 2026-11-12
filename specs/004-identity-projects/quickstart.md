# Quickstart: validate MVP 2 (accounts and server-saved projects)

This guide runs the feature end to end and records the evidence (Constitution V.8). The behaviour
is defined in [contracts/](contracts/) and [data-model.md](data-model.md); this guide doesn't
repeat it. Run every step from the repository root.

## 1. Prerequisites

- **Tools**: Node 24 + pnpm 10, uv, .NET SDK 10 (`dotnet --list-sdks` shows 10.x), and Docker
  Desktop with Compose v2.23 or later (for volume subpaths).
- **`.env`**: none is needed. If you have your own `.env` (for example `SF_WEB_PORT`), it is used
  as it is. The steps below never create or edit it.
- **Browser address**: use `http://localhost:<SF_WEB_PORT>`, not `127.0.0.1` (research R5).

## 2. Static checks and unit, integration and contract tests

```bash
tools\verify.cmd
```

Expected: every step PASS. The new `dotnet-*` steps cover:

- format;
- build with analyzers as errors;
- tests with Testcontainers;
- the 80 % coverage floor on Domain + Application.

The `contracts` step also checks the two new OpenAPI documents and their generated clients.

## 3. Start the stack

```bash
docker compose up --build -d --wait
```

Expected:

- all long-running services are healthy;
- `identity-migrate` and `project-migrate` show `Exited (0)` in `docker compose ps -a`.

## 4. Stack properties and isolation

```bash
node infra/compose/verify-stack.mjs
```

```bash
node infra/compose/verify-isolation.mjs
```

Expected: every check passes
([compose-stack.md §3 – §4](contracts/compose-stack.md)), and the isolation table shows only 404
`PROJECT_NOT_FOUND`.

## 5. Journeys in the browser (automated)

```bash
pnpm --filter web e2e:container
```

This covers US1 – US6 in Chromium and Firefox, with axe on every view in
[editor-ui.md](contracts/editor-ui.md). It includes:

- the two-tab conflict;
- session expiry with the edits kept;
- the MVP 1 local-file suite, signed out and signed in (SC-008).

## 6. Manual checks (record the results in the PR)

1. **Sign-up time** (SC-001): sign up with a new email and time it until the dashboard shows
   (< 1 min).
2. **Lock-out** (US1 AS4): type a wrong password 5 times, then the right one. It is refused with
   "Try again in N minutes". An unknown email gives the same messages.
3. **Projects** (US2): create, rename, duplicate, archive and restore a project. Search by part of
   a name, in mixed case.
4. **Autosave and conflict** (US3): edit, stop, and see "Saved HH:MM" within 5 s. Then open the
   same project in a second tab, save there, and edit in the first tab. The conflict dialog
   appears. Check both "Save as copy" and "Reload latest".
5. **Offline** (US3 AS6): run `docker compose stop project-service`, edit, and see "Not saved —
   retrying". Then run `docker compose start project-service` and see "Saved" without any action.
6. **Revisions** (US4): restore an older revision. A new revision appears and the history keeps
   all of them.
7. **Sign-out** (US1 AS5): with two tabs open, sign out in one. The other tab is signed out at
   once.
8. **Keyboard**: go through the dashboard and the sign-in page with the keyboard only (SC-007).

## 7. Performance (SC-004, SC-005)

```bash
pnpm --filter web perf
```

Expected:

- `autosave p95 ≤ 5000 ms` (40 edits);
- `open 100-table project p95 ≤ 2000 ms` (20 opens).

The numbers are written to the perf report.

## 8. Stop and reset

```bash
docker compose down
```

To also delete accounts, projects and the generated database passwords:

```bash
docker compose down -v
```

Deleting only a credentials volume without its data volume makes that database refuse logins
(research R3). Use `down -v` to reset both together.
