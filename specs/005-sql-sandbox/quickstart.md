# Quickstart: validating the Safe SQL Sandbox

How to prove the feature works end to end. It links to the contracts rather than repeating them.
Record every result, including failures as they happened, in
`checklists/quickstart-run.md` (V.8).

## 1. Prerequisites

- A branch that contains feature 004 and this feature (plan: Dependency on feature 004).
- Docker Desktop / Engine with Compose 2.23+; Node 24 + pnpm; .NET SDK 10; uv (engine).
- No `.env` is needed. An existing `.env` with `SF_WEB_PORT` is honoured and never edited.

## 2. Static checks

```bash
tools\verify.cmd
```

Expected: format, lint, types, contracts (OpenAPI + AsyncAPI drift), unit tests and both new .NET
solutions (format, tests, coverage ≥ 80 % on Domain + Application) all PASS.

## 3. Start the stack

```bash
docker compose up --build -d --wait
```

Expected: every service is healthy, `sandbox-secrets` exited 0, and `sandbox-anchor` is gone. Then
run the stack checks:

```bash
node infra/compose/verify-stack.mjs
```

Expected: all checks of [compose-stack.md §3](contracts/compose-stack.md) PASS.

## 4. Containment (US3, SC-002, SC-003)

```bash
node infra/compose/verify-sandbox.mjs
```

Expected: every probe P1 – P11, N1 – N4 and T1 – T2 PASS, each with its positive control;
`verify-sandbox-result.txt` written.

## 5. Journeys (US1, US2, US4 – US6, SC-004, SC-009)

```bash
pnpm --filter web e2e:container
```

Expected: the `@stack` sandbox journeys pass with 0 axe violations, alongside the existing suites.
The cross-user cases of the isolation suite now include the five sandbox operations:

```bash
node infra/compose/verify-isolation.mjs
```

## 6. Manual walk-through

1. Sign up, create a project with two related tables, save.
2. "Run in sandbox": the status goes Queued → Running → Succeeded within a few seconds. The Result
   tab lists both tables, their columns, the PK, the FK with its actions and the index, all with
   the script's names. The Script tab shows the script; "Copy script" works.
3. Add a column with an invalid default directly in the model so it has an error. "Run in
   sandbox" shows the validation errors and nothing is queued.
4. Edit without saving and choose "Run in sandbox": you are offered "Save and run".
5. Start a run and request another at once: the second is refused with "You already have a run in
   progress".
6. Open the History tab: runs are newest first.
7. With keyboard only: open the panel, switch tabs, copy the script, close with Escape.

## 7. Performance (SC-001, SC-006)

```bash
pnpm --filter web perf -- --grep sandbox
```

Expected: the perf model's request-to-result median is under 15 s over 5 runs.

```bash
node infra/compose/verify-sandbox.mjs --burst
```

Expected: the queue stays ≤ 50, every refusal arrives in under 1 s, and the 004 budgets hold.

## 8. Full verification

```bash
tools\verify.cmd full
```

Expected: every step PASS, including `verify-sandbox`.
