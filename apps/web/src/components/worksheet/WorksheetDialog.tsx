/**
 * The SQL Worksheet (feature 018; US1 – US3, FR-050 – FR-055): type a read-only query against the
 * saved revision's tables and rows, Run (or Ctrl/Cmd+Enter), and read the results. While a query
 * runs, Run becomes Cancel. A refusal marks its position in the editor and says why. Results and
 * errors are announced politely. Closing the dialog ends the session.
 */
import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import type { WorksheetStore } from "@/app/worksheet/worksheetStore";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { SqlEditor } from "./sqlEditor";
import { WorksheetResults, resultSummary } from "./WorksheetResults";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const buttonClass = `inline-flex h-8 items-center rounded-md border border-input bg-background px-3 text-sm font-medium text-ink hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;
const primaryClass = `inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-header-hover disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;

const HELP =
  "Ctrl+Enter (⌘+Enter) runs the query. Tab indents; press Escape, then Tab, to leave the editor.";

function useMinutesLeft(store: WorksheetStore, expiresAt: string | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      store.getState().tick();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [store, expiresAt]);
  if (!expiresAt) return null;
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 60_000));
}

/** Mounts the lazily loaded editor into `host` for the ready session. */
function useSqlEditor(
  store: WorksheetStore,
  host: HTMLDivElement | null,
  sessionId: string | null,
) {
  const editor = useRef<SqlEditor | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!host || !sessionId) return;
    let disposed = false;
    void import("./sqlEditor").then(({ mountSqlEditor }) => {
      if (disposed) return;
      const state = store.getState();
      const schema = Object.fromEntries(
        (state.session?.tables ?? []).map((t) => [t.name, t.columns.map((c) => c.name)]),
      );
      editor.current = mountSqlEditor(host, {
        doc: state.sql,
        schema,
        label: "SQL query",
        help: HELP,
        onChange: (sql) => store.getState().setSql(sql),
        onRun: () => void store.getState().run(),
      });
      setLoaded(true);
    });
    return () => {
      disposed = true;
      editor.current?.destroy();
      editor.current = null;
      setLoaded(false);
    };
  }, [store, host, sessionId]);
  return { editor, loaded };
}

export function WorksheetDialog({ store }: { store: WorksheetStore }) {
  const open = useStore(store, (s) => s.open);
  const phase = useStore(store, (s) => s.phase);
  const session = useStore(store, (s) => s.session);
  const message = useStore(store, (s) => s.message);
  const running = useStore(store, (s) => s.running);
  const result = useStore(store, (s) => s.result);
  const error = useStore(store, (s) => s.error);
  const projectId = useStore(store, (s) => s.projectId);
  const minutes = useMinutesLeft(store, phase === "ready" ? session?.expiresAt : undefined);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const ready = phase === "ready" && session !== null;
  const { editor, loaded } = useSqlEditor(store, ready ? host : null, ready ? session.id : null);
  const state = store.getState();

  useEffect(() => {
    editor.current?.mark(error?.position?.offset ?? null);
  }, [editor, error, loaded]);

  const announcement = running
    ? "Running the query…"
    : error
      ? `${error.code === "SQL_SYNTAX" ? "Syntax error" : "The query didn't run"}: ${error.message}`
      : result && session
        ? `Query finished: ${resultSummary(result, session.limits.maxRows, session.limits.maxBytes)}`
        : "";

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : void state.close())}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-4xl"
        // Escape in the editor belongs to the editor: it closes the completion list, or starts
        // the escape hatch (Escape, then Tab leaves the editor). The dialog sees it first and
        // must prevent it to stay open, so it hands it to the editor. A second Escape, outside
        // the editor, closes the dialog.
        onEscapeKeyDown={(event) => {
          if (host && event.target instanceof Node && host.contains(event.target)) {
            event.preventDefault();
            editor.current?.escape();
          }
        }}
      >
        <div className="flex flex-col gap-1 pr-8">
          <DialogTitle>SQL Worksheet</DialogTitle>
          <DialogDescription>
            {session && phase === "ready"
              ? `Read-only queries on revision ${session.revision} in a temporary sandbox database. Ends in ${minutes ?? 15} ${minutes === 1 ? "minute" : "minutes"}.`
              : "Read-only queries on the saved revision, in a temporary sandbox database kept for up to 15 minutes."}
          </DialogDescription>
        </div>

        <div role="status" aria-live="polite" className="text-sm">
          {phase === "starting" ? "Starting the worksheet session…" : null}
          {phase === "failed" || phase === "ended" ? message : null}
        </div>
        {(phase === "failed" || phase === "ended") && projectId ? (
          <div>
            <button
              type="button"
              className={primaryClass}
              onClick={() => void state.openDialog(projectId)}
            >
              Start a new session
            </button>
          </div>
        ) : null}

        {ready ? (
          <div className="flex flex-col gap-3">
            {session.tables.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                Tables: {session.tables.map((t) => t.name).join(", ")}
              </p>
            ) : null}
            <div ref={setHost} data-testid="sql-editor" />
            {!loaded ? <p className="text-sm">Loading the editor…</p> : null}
            <div className="flex flex-wrap items-center gap-2">
              {running ? (
                <button type="button" className={primaryClass} onClick={() => void state.cancel()}>
                  Cancel
                </button>
              ) : (
                <button type="button" className={primaryClass} onClick={() => void state.run()}>
                  Run
                </button>
              )}
              <span className="ml-auto">
                <button type="button" className={buttonClass} onClick={() => void state.end()}>
                  End session
                </button>
              </span>
            </div>
          </div>
        ) : null}

        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
        {error ? (
          <section aria-label="Query error" className="flex flex-col gap-1">
            <p className="text-sm font-medium text-error">
              {error.code === "SQL_SYNTAX" ? "Syntax error" : "The query didn't run"}
              {error.position
                ? ` (line ${error.position.line}, column ${error.position.column})`
                : ""}
            </p>
            <p className="text-sm text-ink">{error.message}</p>
          </section>
        ) : null}
        {result && session && !error ? (
          <WorksheetResults
            result={result}
            maxRows={session.limits.maxRows}
            maxBytes={session.limits.maxBytes}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
