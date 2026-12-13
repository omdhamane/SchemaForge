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

## Import SQL (feature 007)

File → Import SQL… (also in the command palette, and as a dashboard card when signed in) turns a
PostgreSQL script into a model. Paste the script or choose a `.sql` file (at most 1 MB), choose
"Read script", review what will be imported and the report, then Import. The schema engine reads
the script as text and never runs it; statements and clauses the model can't hold (views,
functions, `CHECK`, other index methods, …) are listed with their line numbers. Signed out, the
model opens as a new local file (after asking about unsaved changes); signed in, it becomes a new
project. Either way it is auto-laid out and starts with an empty undo history.

**SQL Server scripts (feature 012).** The dialog's "Dialect" choice is "Detect automatically" (the
default), "PostgreSQL" or "SQL Server (T-SQL)", and the review says which one the script was read
as. Scripts generated by SQL Server Management Studio import directly: `GO` batches, `[bracket]`
names (their case is kept; references match without regard to case), the `dbo.` prefix,
`IDENTITY(n,m)`, `CLUSTERED`/`NONCLUSTERED` keys, `ALTER TABLE … WITH CHECK ADD CONSTRAINT … FOREIGN
KEY` and `ADD CONSTRAINT … DEFAULT … FOR`, and `CREATE [UNIQUE] [NON]CLUSTERED INDEX`. Types map to
the model's (`nvarchar(max)` → `text`, `bit` → `boolean`, `money` → `numeric(19,4)`, `datetime2` →
`timestamp`, `uniqueidentifier` → `uuid`, …; others become `text`), as do the common defaults
(`getdate()` → `now()`, `newid()` → `gen_random_uuid()`, `((0))` → `0`). `USE`, `SET`, `ON
[PRIMARY]`, `WITH (…)`, `CHECK CONSTRAINT`, views, procedures, triggers and anything else are
listed in the report with their lines. Choosing "PostgreSQL" for a SQL Server script lists every
statement as skipped instead.

## Export image (feature 008)

File → Export image… (also `Ctrl+Alt+E` and the command palette) downloads the diagram as SVG or
PNG, drawn in the browser; nothing is sent anywhere and the CSP is unchanged.

- **Area**: the whole diagram (every table, including off-screen ones, with a 32 px margin) or the
  current view (exactly the visible canvas at the current zoom).
- **PNG**: 1x or 2x, white or transparent background; refused past 16,384 px per side or 100
  million pixels (choose 1x, the current view or SVG then).
- **What is drawn**: tables, columns, types, the PK/FK/NN/ID badges and relationships with their
  crow's-foot markers, as on the canvas; never the selection, validation highlights, handles,
  menus, minimap or controls. SVG text is real text; the file holds nothing that isn't drawn.
- **File name**: the model's file name (`shop.schemaforge.json` → `shop.svg`), the project's name,
  or `untitled`. The last options are remembered in the browser.

The export draws from the model with the canvas's geometry (`src/domain/export/geometry.ts`,
shared with the relationship edges), not from the page, so it doesn't depend on what is rendered.

## Table data (feature 010)

Table menu → Edit data… (also the Properties panel's "Edit data (n rows)" and the command palette)
opens a grid of the table's rows, saved with the model (at most 1,000 rows per table).

- **Keys**: arrows, Home/End, Ctrl+Home/End move; typing, Enter or F2 edits; Enter/Tab commit and
  move; Escape cancels; Delete sets NULL; Ctrl+Delete deletes the row; Ctrl+Enter adds one after
  it; Ctrl+V pastes tab-separated cells from a spreadsheet (an empty cell becomes NULL). Undo and
  redo cover every change.
- **Cells**: a value, `NULL`, or `default` (not set: the column's default or identity applies).
  Booleans offer true/false, dates a date field, json a multi-line field.
- **Checks** (`SF-V100` – `SF-V108`, the same in the schema engine): NULL in NOT NULL, invalid
  values, too long, out of precision, duplicate primary/unique keys, foreign keys without a parent
  row, rows referencing each other in a cycle. Problem cells are marked; the Valid badge counts
  them. Grammar per type: `specs/010-table-data/contracts/data-checks.md`.
- **SQL**: Generate SQL ends with one INSERT per row, parents first; values are escaped literals.
- **Sandbox**: "Check data in sandbox" (server projects) runs the saved revision with its rows and
  lists the stored rows; a PostgreSQL error names the row it came from ("Go to row").

## Faster data entry (feature 011)

In the data grid's toolbar (and the command palette):

- **Import CSV…**: choose a UTF-8 file (BOM optional, comma or semicolon, a header line, at most
  1,000 rows and 1 MB). Headers are matched to columns by name (case, spaces, `-` and `_` ignored);
  change any mapping or choose "Don't import". The preview marks every cell the data checks reject;
  "Import with n problems" is allowed, like pasting. Append or replace; one undo step. An empty
  field is NULL, `""` the empty string.
- **Generate sample rows…**: a row count per table and a seed. Parents are filled first, foreign
  keys point at existing rows, keys stay unique, and values fit each type and size, so the rows
  pass the data checks. Identity columns are left to the database unless a foreign key refers to
  them (then they get explicit values, which don't advance PostgreSQL's sequence); defaulted
  columns outside keys use their default. The same model, counts and seed give the same rows.

## Editing and navigation (feature 006)

`Ctrl` is `⌘` on macOS. Every action is also in the command palette (`Ctrl+K`).

| What | How |
| --- | --- |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Shift+Z` (also `Ctrl+Y` on Windows and Linux), or the editor bar buttons. Every model change can be undone, up to 100 steps; opening a file or project starts a new history. In a text field, `Ctrl+Z` undoes the typing. |
| Rename in place | Double-click a table's or column's name on the canvas, or press `F2` on a focused table (or a focused column row). `Enter` or leaving the field applies it, `Esc` cancels. |
| Enter adds the next column | `Enter` in a column name (canvas or Properties) adds a new column after it, ready to name; `Esc` on that new, untouched column removes it. |
| Column type | Type to filter the list, `↓`/`↑` to move, `Enter` to choose, `Esc` to keep the old type. |
| Search Nodes | `Ctrl+Shift+F`, or Modeling Tools → Search Nodes: find a table or column and go to it. |
| Move without dragging | The table menu (`…` on the table, or `Shift+F10` on a focused table) → Move…: arrow buttons and X/Y fields. `Shift+Arrow` still moves a focused table one grid step. |
| Relationships | The table menu or a column's menu (`…` in Properties) → Add relationship…, Modeling Tools → Create Relation, `R`, or drag between tables. The dialog says what the relationship means. |
| Dashboard | Project cards with search, sort (last edited, name, created; kept per user), the last four projects opened under "Recent", and "Continue <project>". |
| Back to projects | "Projects" in the header or the breadcrumb (asks first if a local file has unsaved changes). |

Recent projects and preferences (dashboard sort, open sections of Properties) are kept in the
browser's storage for the signed-in user, keyed by user ID (never the email).

## Supported browsers

| Browser                         | Support                                                                                      |
| ------------------------------- | -------------------------------------------------------------------------------------------- |
| Chrome, Edge (current, desktop) | Full: Save writes back to the same file through the File System Access API                   |
| Firefox (current, desktop)      | Full editing; files use the fallback: **Save downloads** a file, **Open uses a file chooser** |
| Safari (current, desktop)       | Expected to work with the same fallback; not covered by automated tests                      |

With the fallback, every save is a download, so the browser decides the file name and location
(usually the Downloads folder, with a number added if the name exists).

## Known limitations (MVP 1)

- Unsaved work on a local file is lost when the tab closes (the editor warns before closing); the
  undo history isn't kept across reloads.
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
