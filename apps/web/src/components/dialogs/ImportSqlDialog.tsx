/**
 * "Import SQL" (feature 007; FR-001 - FR-007, FR-060, FR-061, contracts/import-ui.md §2 – §4).
 * Step 1: paste or choose a `.sql` file, pick the dialect (feature 012: detect automatically,
 * PostgreSQL or SQL Server), then "Read script". Step 2: what will be imported, the
 * report, and (signed in) the project name; "Import" or "Import with n problems". The polite
 * announcement lives outside the dialog, so "Imported n tables." is heard after it closes.
 * Feature 014: the rows per table from INSERT statements; an INSERT-only script read in the editor
 * adds its rows to the open schema ("Add rows").
 */
import { useEffect, useId, useRef } from "react";
import { useStore } from "zustand";
import type { ImportSqlStore } from "@/app/sqlImport/store";
import { MAX_SQL_BYTES, type SqlDialect } from "@/app/sqlImport/requestImport";
import { ImportReport } from "@/components/sqlImport/ImportReport";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const primary = `inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60 ${focusRing}`;
const secondary = `inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 text-sm font-medium text-ink hover:bg-muted ${focusRing}`;

function size(bytes: number): string {
  return bytes < 1024 ? `${bytes} bytes` : `${Math.ceil(bytes / 1024)} KB`;
}

const DIALECTS: Array<[SqlDialect, string]> = [
  ["auto", "Detect automatically"],
  ["postgresql", "PostgreSQL"],
  ["sqlserver", "SQL Server (T-SQL)"],
];
const READ_AS = { postgresql: "PostgreSQL", sqlserver: "SQL Server (T-SQL)" } as const;

const SUMMARY_LABELS: Array<
  [keyof NonNullable<ReturnType<ImportSqlStore["getState"]>["summary"]>, string]
> = [
  ["tables", "Tables"],
  ["columns", "Columns"],
  ["primaryKeys", "Primary keys"],
  ["uniqueConstraints", "Unique constraints"],
  ["indexes", "Indexes"],
  ["relationships", "Relationships"],
];

export function ImportSqlAnnouncer({ store }: { store: ImportSqlStore }) {
  const announcement = useStore(store, (s) => s.announcement);
  const id = useStore(store, (s) => s.announceId);
  return (
    <p role="status" aria-live="polite" className="sr-only" data-testid="import-announcement">
      <span key={id}>{announcement}</span>
    </p>
  );
}

export function ImportSqlDialog({ store, signedIn }: { store: ImportSqlStore; signedIn: boolean }) {
  const state = useStore(store);
  const ids = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // Focus follows the step: the review heading after reading, the script after "Back".
  const previousStep = useRef(state.step);
  useEffect(() => {
    if (state.step === "review") reviewHeading.current?.focus();
    else if (previousStep.current === "review") textarea.current?.focus();
    previousStep.current = state.step;
  }, [state.step]);

  const bytes = new TextEncoder().encode(state.text).byteLength;
  const errors = state.problems;
  const rowsMode = state.mode === "rows";
  // Another dialect (SF-I015, e.g. SQL Server): its message leads the review.
  const dialect = state.report.find((item) => item.code === "SF-I015");
  // Nothing to import: Import is disabled and says why (no empty project or model).
  const nothing =
    state.step === "review" &&
    (rowsMode ? state.rowTotal === 0 : (state.summary?.tables ?? 0) === 0);
  const action = rowsMode ? "Add rows" : "Import";

  return (
    <>
      <ImportSqlAnnouncer store={store} />
      <Dialog
        open={state.open}
        onOpenChange={(open) => (open ? undefined : store.getState().close())}
      >
        <DialogContent
          className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            textarea.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Import SQL</DialogTitle>
            <DialogDescription>
              Turn a PostgreSQL or SQL Server script into a model. The script is read, never run.
            </DialogDescription>
          </DialogHeader>

          {state.step === "script" ? (
            <form
              className="flex flex-col gap-3"
              aria-busy={state.status === "reading"}
              onSubmit={(event) => {
                event.preventDefault();
                void store.getState().read();
              }}
            >
              <div className="flex flex-col gap-1">
                <label htmlFor={`${ids}-sql`} className="text-body-sm font-medium">
                  SQL script
                </label>
                <textarea
                  id={`${ids}-sql`}
                  ref={textarea}
                  value={state.text}
                  onChange={(event) => store.getState().setText(event.target.value)}
                  spellCheck={false}
                  rows={12}
                  aria-describedby={`${ids}-size${state.error ? ` ${ids}-error` : ""}`}
                  className={`w-full resize-y rounded-input border border-sf-input-border bg-surface p-2 font-mono text-sm text-ink ${focusRing}`}
                />
                <p id={`${ids}-size`} className="text-caption text-muted-foreground">
                  {size(bytes)} of 1 MB
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={`${ids}-dialect`} className="text-body-sm font-medium">
                  Dialect
                </label>
                <select
                  id={`${ids}-dialect`}
                  value={state.dialect}
                  onChange={(event) =>
                    store.getState().setDialect(event.target.value as SqlDialect)
                  }
                  className={`h-9 w-fit rounded-input border border-sf-input-border bg-surface px-2 text-sm text-ink ${focusRing}`}
                >
                  {DIALECTS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <input
                  ref={fileInput}
                  id={`${ids}-file`}
                  type="file"
                  accept=".sql,text/plain"
                  // Not shown and not a target of its own: the button below opens it.
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void store.getState().chooseFile(file);
                    event.target.value = "";
                  }}
                />
                <button
                  type="button"
                  className={secondary}
                  onClick={() => fileInput.current?.click()}
                >
                  Choose a .sql file…
                </button>
              </div>
              {state.error ? (
                <p id={`${ids}-error`} role="alert" className="text-sm font-medium text-error">
                  {state.error}
                </p>
              ) : null}
              <DialogFooter>
                <button
                  type="button"
                  className={secondary}
                  onClick={() => store.getState().close()}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={primary}
                  disabled={
                    state.status === "reading" || state.text.trim() === "" || bytes > MAX_SQL_BYTES
                  }
                >
                  {state.status === "reading" ? "Reading…" : "Read script"}
                </button>
              </DialogFooter>
            </form>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!nothing) void store.getState().confirm();
              }}
            >
              <h3
                ref={reviewHeading}
                tabIndex={-1}
                className="text-title font-semibold focus:outline-none"
              >
                What will be imported
              </h3>
              {state.readAs ? (
                <p className="text-body-sm text-muted-foreground" data-testid="import-read-as">
                  Read as {READ_AS[state.readAs]}
                </p>
              ) : null}
              {dialect ? (
                <p
                  role="alert"
                  className="rounded-input border border-error bg-surface px-3 py-2 text-sm font-medium text-error"
                >
                  {dialect.message}
                </p>
              ) : null}
              {rowsMode ? (
                <p className="text-body-sm text-ink" data-testid="import-rows-mode">
                  The script creates no tables. Its rows will be added to the schema open in the
                  editor, after the rows already there.
                </p>
              ) : (
                <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-body-sm sm:grid-cols-3">
                  {SUMMARY_LABELS.map(([key, label]) => (
                    <div key={key} className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="font-medium">{state.summary?.[key] ?? 0}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {state.rowCounts.length > 0 ? (
                <section aria-labelledby={`${ids}-rows`}>
                  <h3 id={`${ids}-rows`} className="text-title font-semibold">
                    Rows ({state.rowTotal.toLocaleString("en-US")})
                  </h3>
                  <dl
                    className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-body-sm sm:grid-cols-3"
                    data-testid="import-row-counts"
                  >
                    {state.rowCounts.map((count) => (
                      <div key={count.tableId} className="flex justify-between gap-2">
                        <dt className="truncate text-muted-foreground" title={count.table}>
                          {count.table}
                        </dt>
                        <dd className="font-medium">{count.rows.toLocaleString("en-US")}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ) : null}
              <section aria-labelledby={`${ids}-report`}>
                <h3 id={`${ids}-report`} className="text-title font-semibold">
                  Report
                </h3>
                <div className="mt-2">
                  <ImportReport report={state.report} headingLevel={4} />
                </div>
              </section>
              {signedIn && !rowsMode ? (
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${ids}-name`} className="text-body-sm font-medium">
                    Schema name
                  </label>
                  <input
                    id={`${ids}-name`}
                    value={state.projectName}
                    onChange={(event) => store.getState().setProjectName(event.target.value)}
                    aria-invalid={state.projectError ? true : undefined}
                    aria-describedby={state.projectError ? `${ids}-name-error` : undefined}
                    className={`h-9 rounded-input border border-sf-input-border bg-surface px-2 text-sm ${focusRing} aria-invalid:border-error`}
                  />
                  {state.projectError ? (
                    <p
                      id={`${ids}-name-error`}
                      role="alert"
                      className="text-sm font-medium text-error"
                    >
                      {state.projectError}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {rowsMode && state.projectError ? (
                <p role="alert" className="text-sm font-medium text-error">
                  {state.projectError}
                </p>
              ) : null}
              {nothing ? (
                <p id={`${ids}-nothing`} className="text-sm text-ink">
                  {rowsMode
                    ? "Nothing would be added: none of the rows fit the open schema."
                    : "Nothing would be imported: the script has no table SchemaForge can read."}
                </p>
              ) : null}
              <DialogFooter>
                <button type="button" className={secondary} onClick={() => store.getState().back()}>
                  Back
                </button>
                <button
                  type="button"
                  className={secondary}
                  onClick={() => store.getState().close()}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`${primary} aria-disabled:opacity-60`}
                  disabled={state.status === "creating"}
                  aria-disabled={nothing || undefined}
                  aria-describedby={nothing ? `${ids}-nothing` : undefined}
                >
                  {errors > 0
                    ? `${action} with ${errors} problem${errors === 1 ? "" : "s"}`
                    : action}
                </button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
