/**
 * The SQL Worksheet page (feature 018; US1 – US3, FR-050 – FR-055), at `/projects/<id>/worksheet`:
 * read-only queries on the saved revision in a temporary sandbox database.
 *
 * Layout, with resizable panes (drag or arrow keys on a splitter, or the pane buttons):
 * - Left: the object explorer (schema → tables → columns). A click inserts a name at the cursor.
 * - Top: the worksheet tabs (new, rename, close; in memory only), the schema context and Run.
 *   Run takes the selection, else the statement at the cursor; Ctrl/Cmd+Enter does the same.
 *   While a query runs, Run becomes Cancel.
 * - Middle: the editor, with line numbers, a run marker per statement and the statement at the
 *   cursor highlighted. A refusal underlines its position.
 * - Bottom: Results (grid and status bar), Query details and History.
 *
 * Results and errors are announced politely. Leaving the page ends the session.
 */
import {
  ArrowLeft,
  Database,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Play,
  Plus,
  Square,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useStore } from "zustand";
import { toCsv } from "@/app/worksheet/results";
import {
  selectActiveTab,
  type QueryRecord,
  type WorksheetStore,
} from "@/app/worksheet/worksheetStore";
import { downloadBlob } from "@/app/export/download";
import type { Model } from "@/domain/model";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ObjectExplorer, type KeyInfo } from "./ObjectExplorer";
import { QueryDetails, QueryHistory, StatusBar } from "./QueryPanels";
import { Splitter } from "./Splitter";
import type { SqlEditor } from "./sqlEditor";
import { primaryButton, secondaryButton, toolButton } from "./styles";
import { WorksheetResults, resultSummary } from "./WorksheetResults";

const HELP =
  "Ctrl+Enter (⌘+Enter) runs the selection, or the statement at the cursor. Tab indents; press Escape, then Tab, to leave the editor.";

const EXPLORER = { min: 180, max: 480, initial: 256 };
const EDITOR = { min: 96, initial: 260 };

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

/** Primary and foreign keys of the open model, by table and column name. */
function keyInfo(model: Model | null): KeyInfo {
  const primary = new Map<string, Set<string>>();
  const foreign = new Map<string, Map<string, string>>();
  if (!model) return { primary, foreign };
  const tables = new Map(model.schema.tables.map((t) => [t.id, t]));
  for (const table of model.schema.tables) {
    const names = new Map(table.columns.map((c) => [c.id, c.name]));
    if (table.primaryKey)
      primary.set(
        table.name,
        new Set(table.primaryKey.columnIds.flatMap((id) => names.get(id) ?? [])),
      );
  }
  for (const fk of model.schema.foreignKeys) {
    const child = tables.get(fk.childTableId);
    const parent = tables.get(fk.parentTableId);
    if (!child || !parent) continue;
    const columns = foreign.get(child.name) ?? new Map<string, string>();
    for (const id of fk.childColumnIds) {
      const name = child.columns.find((c) => c.id === id)?.name;
      if (name) columns.set(name, parent.name);
    }
    foreign.set(child.name, columns);
  }
  return { primary, foreign };
}

/** Arrow-key movement for a WAI-ARIA tablist with automatic activation. */
function tabKeys(
  event: KeyboardEvent,
  ids: readonly string[],
  current: string,
  select: (id: string) => void,
  container: HTMLElement | null,
  attribute: string,
) {
  const index = ids.indexOf(current);
  const next =
    event.key === "ArrowRight"
      ? ids[(index + 1) % ids.length]
      : event.key === "ArrowLeft"
        ? ids[(index - 1 + ids.length) % ids.length]
        : event.key === "Home"
          ? ids[0]
          : event.key === "End"
            ? ids.at(-1)
            : undefined;
  if (next === undefined) return false;
  event.preventDefault();
  select(next);
  queueMicrotask(() =>
    container?.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(next)}"]`)?.focus(),
  );
  return true;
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
      const tab = selectActiveTab(state);
      editor.current = mountSqlEditor(host, {
        doc: tab.sql,
        schema,
        label: "SQL query",
        help: HELP,
        onChange: (sql) => store.getState().setSql(sql),
        onRun: (target) => void store.getState().run(target),
      });
      editor.current.load(tab.id, tab.sql);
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

type BottomTab = "results" | "details" | "history";
const BOTTOM: Array<{ id: BottomTab; label: string }> = [
  { id: "results", label: "Results" },
  { id: "details", label: "Query details" },
  { id: "history", label: "History" },
];

function RenameDialog({
  name,
  onCancel,
  onSave,
}: {
  name: string | null;
  onCancel(): void;
  onSave(name: string): void;
}) {
  const [value, setValue] = useState(name ?? "");
  const inputId = useId();
  return (
    <Dialog open={name !== null} onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (value.trim()) onSave(value);
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename worksheet</DialogTitle>
            <DialogDescription>
              Worksheet names are kept until you leave SchemaForge.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1">
            <label htmlFor={inputId} className="text-sm font-medium text-ink">
              Name
            </label>
            <input
              id={inputId}
              value={value}
              maxLength={60}
              onChange={(event) => setValue(event.target.value)}
              className="h-9 rounded-input border border-input bg-background px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            />
          </div>
          <DialogFooter>
            <button type="button" className={secondaryButton} onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className={primaryButton} disabled={!value.trim()}>
              Rename
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const fileSafe = (text: string) =>
  text
    .trim()
    .replace(/[^\p{L}\p{N}._-]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "worksheet";

export function WorksheetPage({
  store,
  projectId,
  projectName,
  model,
  header,
  onBack,
}: {
  store: WorksheetStore;
  projectId: string;
  projectName: string;
  model: Model | null;
  /** The app header (the page's banner). */
  header: ReactNode;
  onBack(): void;
}) {
  const phase = useStore(store, (s) => s.phase);
  const session = useStore(store, (s) => s.session);
  const message = useStore(store, (s) => s.message);
  const tabs = useStore(store, (s) => s.tabs);
  const activeTabId = useStore(store, (s) => s.activeTabId);
  const history = useStore(store, (s) => s.history);
  const tab = useStore(store, selectActiveTab);
  const minutes = useMinutesLeft(store, phase === "ready" ? session?.expiresAt : undefined);
  const ready = phase === "ready" && session !== null;
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const { editor, loaded } = useSqlEditor(store, ready ? host : null, ready ? session.id : null);
  const state = store.getState();

  const [explorerWidth, setExplorerWidth] = useState(EXPLORER.initial);
  // On a narrow screen the explorer starts hidden, so the editor and results get the width.
  const [explorerOpen, setExplorerOpen] = useState(() => window.innerWidth >= 768);
  const [editorHeight, setEditorHeight] = useState(EDITOR.initial);
  const [resultsExpanded, setResultsExpanded] = useState(false);
  const [bottom, setBottom] = useState<BottomTab>("results");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [maxEditor, setMaxEditor] = useState(600);
  const column = useRef<HTMLDivElement>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const bottomList = useRef<HTMLDivElement>(null);
  const order = useRef<number[] | null>(null);
  const ids = useId();
  const explorerId = `${ids}-explorer`;
  const editorPaneId = `${ids}-editor`;

  const keys = useMemo(() => keyInfo(model), [model]);
  const record: QueryRecord | null = useMemo(
    () => history.find((r) => r.queryId === tab.lastQueryId) ?? null,
    [history, tab.lastQueryId],
  );

  useEffect(() => {
    void store.getState().openWorksheet(projectId);
  }, [store, projectId]);

  // The editor's pane can grow until the results keep 120 px.
  useEffect(() => {
    const element = column.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setMaxEditor(Math.max(EDITOR.min + 1, element.clientHeight - 160)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ready]);

  // Show the active tab's document and its refusal mark.
  useEffect(() => {
    if (!loaded) return;
    editor.current?.load(tab.id, tab.sql);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the tab changes
  }, [loaded, tab.id]);
  useEffect(() => {
    const offset = tab.error?.position?.offset;
    editor.current?.mark(offset === undefined ? null : tab.runFrom + offset);
  }, [editor, tab.error, tab.runFrom, tab.id, loaded]);

  const run = () => {
    const target = editor.current?.runTarget();
    void store.getState().run(target);
    setBottom("results");
  };

  const insert = (text: string, what: string) => {
    editor.current?.insert(text);
    setNotice(`Inserted ${what}.`);
  };

  const closeTab = (id: string) => {
    store.getState().closeTab(id);
    editor.current?.forget(id);
  };

  const download = () => {
    if (!tab.result) return;
    const csv = toCsv(tab.result.columns, tab.result.rows, order.current ?? undefined);
    downloadBlob(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
      `${fileSafe(projectName)}-${fileSafe(tab.name)}.csv`,
    );
    setNotice("Downloaded the results as CSV.");
  };

  const onOrder = useCallback((next: number[]) => {
    order.current = next;
  }, []);

  const announcement = tab.running
    ? "Running the query…"
    : tab.error
      ? `${tab.error.code === "SQL_SYNTAX" ? "Syntax error" : "The query didn't run"}: ${tab.error.message}`
      : tab.result && session
        ? `Query finished: ${resultSummary(tab.result, session.limits.maxRows, session.limits.maxBytes)}`
        : "";

  const shownEditorHeight = resultsExpanded ? EDITOR.min : Math.min(editorHeight, maxEditor);

  const sessionText = ready
    ? `Revision ${session.revision} · ends in ${minutes ?? 15} ${minutes === 1 ? "minute" : "minutes"}`
    : phase === "starting"
      ? "Starting…"
      : "No session";

  return (
    <div className="flex h-screen min-h-0 flex-col bg-canvas text-ink">
      {header}
      <main className="flex min-h-0 flex-1 flex-col">
        {/* Page bar: back, title, schema context, session */}
        <div className="flex h-12 shrink-0 items-center gap-3 border-b border-sf-divider bg-surface px-3">
          <button type="button" className={toolButton} onClick={onBack}>
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            Back to editor
          </button>
          <span aria-hidden="true" className="h-5 w-px bg-sf-divider" />
          <h1 className="text-title font-semibold text-ink">SQL Worksheet</h1>
          <span
            className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-sf-divider bg-sf-surface-muted px-2.5 py-0.5 text-caption text-ink"
            title="The schema the worksheet queries"
          >
            <Database aria-hidden="true" className="size-3.5 shrink-0 text-sf-blue-text" />
            <span className="sr-only">Schema context: </span>
            <span className="truncate font-medium">{projectName}</span>
            <span aria-hidden="true" className="text-muted-foreground">
              /
            </span>
            <span className="font-mono">public</span>
          </span>
          <span className="ml-auto hidden text-caption text-muted-foreground sm:inline">
            {sessionText}
          </span>
          {ready ? (
            <button type="button" className={secondaryButton} onClick={() => void state.end()}>
              End session
            </button>
          ) : null}
        </div>

        <div role="status" aria-live="polite" className="sr-only">
          {phase === "starting" ? "Starting the worksheet session…" : null}
        </div>

        {phase === "failed" || phase === "ended" || phase === "starting" || phase === "idle" ? (
          <div className="flex flex-1 items-start justify-center p-6">
            <section
              aria-label="Worksheet session"
              className="flex max-w-lg flex-col gap-3 rounded-card border border-card-border bg-surface p-6 shadow-card"
            >
              <p role="status" className="text-body text-ink">
                {phase === "starting" || phase === "idle"
                  ? "Starting the worksheet session…"
                  : message}
              </p>
              <p className="text-body-sm text-muted-foreground">
                Read-only queries on the saved revision, in a temporary sandbox database kept for up
                to 15 minutes.
              </p>
              {phase === "failed" || phase === "ended" ? (
                <div>
                  <button
                    type="button"
                    className={primaryButton}
                    onClick={() => void state.openWorksheet(projectId)}
                  >
                    Start a new session
                  </button>
                </div>
              ) : null}
            </section>
          </div>
        ) : null}

        {ready ? (
          // Ctrl/Cmd+Enter runs from anywhere in the worksheet, not only the editor (which handles
          // it first and prevents it).
          // eslint-disable-next-line jsx-a11y/no-static-element-interactions
          <div
            className="flex min-h-0 flex-1"
            onKeyDown={(event) => {
              if (
                (event.ctrlKey || event.metaKey) &&
                event.key === "Enter" &&
                !event.defaultPrevented
              ) {
                event.preventDefault();
                run();
              }
            }}
          >
            {explorerOpen ? (
              <>
                <div className="shrink-0" style={{ width: explorerWidth }}>
                  <ObjectExplorer
                    id={explorerId}
                    tables={session.tables}
                    keys={keys}
                    onInsert={insert}
                  />
                </div>
                <Splitter
                  orientation="vertical"
                  label="Resize the object explorer"
                  controls={explorerId}
                  value={explorerWidth}
                  min={EXPLORER.min}
                  max={EXPLORER.max}
                  onChange={setExplorerWidth}
                />
              </>
            ) : null}

            <div className="flex min-w-0 flex-1 flex-col">
              {/* Worksheet tabs */}
              <div className="flex h-10 shrink-0 items-end gap-1 border-b border-sf-divider bg-sf-surface-muted px-2">
                <button
                  type="button"
                  className={`${toolButton} mb-1.5`}
                  aria-label={explorerOpen ? "Hide objects" : "Show objects"}
                  title={explorerOpen ? "Hide objects" : "Show objects"}
                  aria-expanded={explorerOpen}
                  aria-controls={explorerOpen ? explorerId : undefined}
                  onClick={() => setExplorerOpen((open) => !open)}
                >
                  {explorerOpen ? (
                    <PanelLeftClose aria-hidden="true" className="size-4" />
                  ) : (
                    <PanelLeftOpen aria-hidden="true" className="size-4" />
                  )}
                </button>
                <div
                  ref={tabList}
                  role="tablist"
                  aria-label="Worksheets"
                  className="flex min-w-0 items-end gap-0.5 overflow-x-auto"
                >
                  {tabs.map((t) => {
                    const selected = t.id === activeTabId;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        id={`${ids}-tab-${t.id}`}
                        data-worksheet-tab={t.id}
                        aria-selected={selected}
                        aria-controls={editorPaneId}
                        tabIndex={selected ? 0 : -1}
                        title={`${t.name} (F2 renames, Delete closes)`}
                        onClick={() => state.selectTab(t.id)}
                        onDoubleClick={() => setRenaming(t.id)}
                        onKeyDown={(event) => {
                          if (
                            tabKeys(
                              event,
                              tabs.map((x) => x.id),
                              t.id,
                              (id) => state.selectTab(id),
                              tabList.current,
                              "data-worksheet-tab",
                            )
                          )
                            return;
                          if (event.key === "F2") {
                            event.preventDefault();
                            setRenaming(t.id);
                          } else if (event.key === "Delete") {
                            event.preventDefault();
                            closeTab(t.id);
                            queueMicrotask(() =>
                              tabList.current
                                ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
                                ?.focus(),
                            );
                          }
                        }}
                        className={[
                          "inline-flex h-8 max-w-48 shrink-0 items-center gap-1.5 rounded-t-md border border-b-0 px-3 text-body-sm",
                          "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
                          selected
                            ? "relative top-px border-sf-divider bg-surface font-semibold text-ink"
                            : "border-transparent text-muted-foreground hover:bg-muted hover:text-ink",
                        ].join(" ")}
                      >
                        {t.running ? (
                          <span
                            aria-hidden="true"
                            className="size-1.5 shrink-0 rounded-full bg-sf-blue"
                          />
                        ) : null}
                        <span className="truncate">{t.name}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mb-1.5 flex items-center gap-0.5">
                  <button
                    type="button"
                    className={toolButton}
                    aria-label="New worksheet"
                    title="New worksheet"
                    onClick={() => {
                      state.newTab();
                      queueMicrotask(() => editor.current?.focus());
                    }}
                  >
                    <Plus aria-hidden="true" className="size-4" />
                  </button>
                  <button
                    type="button"
                    className={toolButton}
                    aria-label={`Rename ${tab.name}`}
                    title="Rename worksheet"
                    onClick={() => setRenaming(tab.id)}
                  >
                    <Pencil aria-hidden="true" className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    className={toolButton}
                    aria-label={`Close ${tab.name}`}
                    title="Close worksheet"
                    onClick={() => closeTab(tab.id)}
                  >
                    <X aria-hidden="true" className="size-4" />
                  </button>
                </div>
              </div>

              <div
                id={editorPaneId}
                role="tabpanel"
                aria-labelledby={`${ids}-tab-${activeTabId}`}
                className="flex min-h-0 flex-1 flex-col"
                ref={column}
              >
                {/* Run toolbar */}
                <div className="flex h-11 shrink-0 items-center gap-2 border-b border-sf-divider bg-surface px-3">
                  <span className="truncate text-caption text-muted-foreground">
                    {projectName} · public · revision {session.revision}
                  </span>
                  <span className="ml-auto hidden text-caption text-muted-foreground md:inline">
                    Ctrl+Enter runs the selection or the statement at the cursor
                  </span>
                  {tab.running ? (
                    <button
                      type="button"
                      className={secondaryButton}
                      onClick={() => void state.cancel()}
                    >
                      <Square aria-hidden="true" className="size-3.5" />
                      Cancel
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`${primaryButton} ml-auto md:ml-0`}
                      onClick={run}
                      aria-keyshortcuts="Control+Enter Meta+Enter"
                    >
                      <Play aria-hidden="true" className="size-3.5" />
                      Run
                    </button>
                  )}
                </div>

                {/* Editor */}
                <div className="flex shrink-0 flex-col" style={{ height: shownEditorHeight }}>
                  <div ref={setHost} data-testid="sql-editor" className="min-h-0 flex-1" />
                  {!loaded ? <p className="p-3 text-sm">Loading the editor…</p> : null}
                </div>
                <Splitter
                  orientation="horizontal"
                  label="Resize the editor"
                  controls={editorPaneId}
                  value={shownEditorHeight}
                  min={EDITOR.min}
                  max={maxEditor}
                  onChange={(value) => {
                    setResultsExpanded(false);
                    setEditorHeight(value);
                  }}
                />

                {/* Bottom panel */}
                <div className="flex min-h-0 flex-1 flex-col bg-surface">
                  <div className="flex h-9 shrink-0 items-end gap-1 border-b border-sf-divider px-2">
                    <div
                      ref={bottomList}
                      role="tablist"
                      aria-label="Query output"
                      className="flex items-end gap-1"
                    >
                      {BOTTOM.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          role="tab"
                          id={`${ids}-bottom-${b.id}`}
                          data-bottom-tab={b.id}
                          aria-selected={bottom === b.id}
                          aria-controls={`${ids}-panel-${b.id}`}
                          tabIndex={bottom === b.id ? 0 : -1}
                          onClick={() => setBottom(b.id)}
                          onKeyDown={(event) =>
                            tabKeys(
                              event,
                              BOTTOM.map((x) => x.id),
                              bottom,
                              (id) => setBottom(id as BottomTab),
                              bottomList.current,
                              "data-bottom-tab",
                            )
                          }
                          className={[
                            "-mb-px h-8 border-b-2 px-2 text-body-sm font-medium",
                            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
                            bottom === b.id
                              ? "border-sf-navy text-ink"
                              : "border-transparent text-muted-foreground hover:text-ink",
                          ].join(" ")}
                        >
                          {b.label}
                          {b.id === "history" && history.length > 0 ? ` (${history.length})` : ""}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className={`${toolButton} mb-1 ml-auto`}
                      aria-pressed={resultsExpanded}
                      onClick={() => setResultsExpanded((value) => !value)}
                    >
                      {resultsExpanded ? (
                        <Minimize2 aria-hidden="true" className="size-3.5" />
                      ) : (
                        <Maximize2 aria-hidden="true" className="size-3.5" />
                      )}
                      Expand results
                    </button>
                  </div>

                  <div
                    id={`${ids}-panel-results`}
                    role="tabpanel"
                    aria-labelledby={`${ids}-bottom-results`}
                    hidden={bottom !== "results"}
                    className="min-h-0 flex-1 flex-col data-[shown=true]:flex"
                    data-shown={bottom === "results"}
                  >
                    {tab.running ? (
                      <p className="p-3 text-body-sm text-ink">Running the query…</p>
                    ) : tab.error ? (
                      <section
                        aria-label="Query error"
                        className="flex flex-col gap-1 overflow-auto p-3"
                      >
                        <p className="text-sm font-medium text-error">
                          {tab.error.code === "SQL_SYNTAX"
                            ? "Syntax error"
                            : "The query didn't run"}
                          {tab.error.position
                            ? ` (line ${tab.error.position.line}, column ${tab.error.position.column})`
                            : ""}
                        </p>
                        <p className="text-sm text-ink">{tab.error.message}</p>
                      </section>
                    ) : tab.result ? (
                      <section aria-label="Results" className="flex min-h-0 flex-1 flex-col">
                        <WorksheetResults
                          key={tab.result.queryId}
                          result={tab.result}
                          onAnnounce={setNotice}
                          onOrder={onOrder}
                        />
                      </section>
                    ) : (
                      <p className="p-3 text-body-sm text-muted-foreground">
                        Run a query to see its results.
                      </p>
                    )}
                    <StatusBar
                      record={tab.running || tab.error || tab.result ? record : null}
                      result={tab.running ? null : tab.result}
                      maxRows={session.limits.maxRows}
                      maxBytes={session.limits.maxBytes}
                      onDownload={download}
                    />
                  </div>
                  <div
                    id={`${ids}-panel-details`}
                    role="tabpanel"
                    aria-labelledby={`${ids}-bottom-details`}
                    hidden={bottom !== "details"}
                    // A scrolling panel is reachable by keyboard (WAI-ARIA tabs; axe
                    // scrollable-region-focusable).
                    tabIndex={0}
                    className="min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    <QueryDetails record={record} />
                  </div>
                  <div
                    id={`${ids}-panel-history`}
                    role="tabpanel"
                    aria-labelledby={`${ids}-bottom-history`}
                    hidden={bottom !== "history"}
                    // A scrolling panel is reachable by keyboard (WAI-ARIA tabs; axe
                    // scrollable-region-focusable).
                    tabIndex={0}
                    className="min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    <QueryHistory
                      history={history}
                      onOpen={(entry) => {
                        state.newTab(entry.sql);
                        setNotice(`Opened the query in ${selectActiveTab(store.getState()).name}.`);
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
        <p role="status" aria-live="polite" className="sr-only">
          {notice}
        </p>
      </main>
      <RenameDialog
        key={renaming ?? "none"}
        name={renaming ? (tabs.find((t) => t.id === renaming)?.name ?? null) : null}
        onCancel={() => setRenaming(null)}
        onSave={(name) => {
          if (renaming) state.renameTab(renaming, name);
          setRenaming(null);
        }}
      />
    </div>
  );
}
