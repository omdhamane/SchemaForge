# Quickstart: Try API (013)

## Prerequisites

- The local stack running (`docker compose up`), with `SF_SANDBOX_MODE=local`.
- A signed-in user with a saved schema that has sample rows (feature 011).

## Scenarios

1. **Start** – open the schema, File > Try API…. Within a few seconds the dialog says the revision and "Ends in 15 minutes" (US1, SC-001).
2. **List** – pick `GET /rest/<table>`, enter `limit=5&sort=-id`, Send. Expect `200 OK`, a time in ms, and at most 5 rows in `items` (US2).
3. **Filters** – `name.ilike=a%` returns only matching rows; `nosuch=1` returns `400 UNKNOWN_COLUMN` (FR-022).
4. **Create, get, update, delete** – POST a body, GET it by key, PATCH one column, DELETE it; then GET returns `404 ROW_NOT_FOUND` (US3).
5. **Constraint** – POST a duplicate key: `409 CONSTRAINT_VIOLATION` (FR-014).
6. **OpenAPI** – Download OpenAPI saves `schemaforge-api-r<revision>.openapi.json`; it validates as OpenAPI 3.1 (US4).
7. **Teardown** – close the dialog; `GET …/api-sessions/<id>` returns status `ended`, and the session database is gone from `sandbox-db`. A session left open ends 15 minutes after it started (FR-005, ADR-0017).
8. **Quotas** – start a second session in another tab: `429 API_SESSION_QUOTA`. More than 120 calls in a minute: `429 API_REQUEST_QUOTA`.

## Automated checks

- `dotnet test` on the worker and orchestrator unit test projects.
- `pnpm --filter api-gateway test`, `pnpm --filter contracts test`, `pnpm --filter web test`.
- `pnpm --filter web exec playwright test tests/e2e/ui-try-api.spec.ts`.
