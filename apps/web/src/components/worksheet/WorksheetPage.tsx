/**
 * The full-page SQL Worksheet (feature 019; FR-001 – FR-014): an object explorer, worksheet tabs,
 * the statement-aware editor and a bottom panel with Results, Query details and History, split by
 * resizable dividers. SchemaForge tokens and branding only. The session lifecycle, the API and the
 * limits are feature 018's: leaving the page ends the session (App closes the store).
 */
import { ArrowLeft, Database, LoaderCircle, PanelLeft, Play, Square } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { useStore } from "zustand";
import type { SessionStore } from "@/app/session/sessionStore";
import { buildExplorer } from "@/app/worksheet/explorer";
import { resultSummary } from "@/app/worksheet/resultTools";
import { activeTab, type WorksheetStore } from "@/app/worksheet/worksheetStore";
import type { Model } from "@/domain/model";
import { AppHeader } from "@/components/shell/AppHeader";
import { PAGE_COLUMN } from "@/components/shell/PageScroll";
import { HistoryList } from "./HistoryList";
import { ObjectExplorer } from "./ObjectExplorer";
import { QueryDetailsView } from "./QueryDetails";
import { ResultsGrid, StatusBar } from "./ResultsGrid";
import { Splitter } from "./Splitter";
import type { SqlEditor } from "./sqlEditor";
import { EDITOR_PANEL_ID, tabId, WorksheetTabs } from "./WorksheetTabs";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const buttonClass = `inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-sm font-medium text-ink hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;
const primaryClass = `inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-header-hover disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;

const HELP =
  "Ctrl+Enter (⌘+Enter) runs the selection, or else the statement at the cursor. Tab indents; press Escape, then Tab, to leave the editor.";

type BottomTab = "results" | "details" | "history";
const BOTTOM_TABS: Array<[BottomTab, string]> = [
  ["results", "Results"],
  ["details", "Query details"],
  ["history", "History"],
];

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

/** Mounts the lazily loaded editor into `host` for the session. */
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
        doc: activeTab(state).sql,
        schema,
        label: "SQL query",
        help: HELP,
        onChange: (sql) => store.getState().setSql(sql),
        onRun: (target) => void store.getState().run(target),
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

const fileSafe = (text: string) => text.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "x";

export function WorksheetPage({
  store,
  session: appSession,
  navigate,
  projectId,
  projectName,
  model,
}: {
  store: WorksheetStore;
  session: SessionStore;
  navigate(path: string): void;
  projectId: string;
  projectName: string;
  model: Model | null;
}) {
  const phase = useStore(store, (s) => s.phase);
  const session = useStore(store, (s) => s.session);
  const message = useStore(store, (s) => s.message);
  const running = useStore(store, (s) => s.running);
  const runningTabId = useStore(store, (s) => s.runningTabId);
  const tabs = useStore(store, (s) => s.tabs);
  const activeTabId = useStore(store, (s) => s.activeTabId);
  const history = useStore(store, (s) => s.history);
  const tab = activeTab({ tabs, activeTabId });
  const ready = phase === "ready" && session !== null;
  const minutes = useMinutesLeft(store, ready ? session.expiresAt : undefined);

  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const { editor, loaded } = useSqlEditor(store, host, session?.id ?? null);
  const [explorerPct, setExplorerPct] = useState(22);
  const [editorPct, setEditorPct] = useState(45);
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [bottom, setBottom] = useState<BottomTab>("results");
  /** A one-off announcement (copy), shown only while the output it is about stays the same. */
  const [notice, setNotice] = useState<{ text: string; about: unknown } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void store.getState().openWorksheet(projectId);
  }, [store, projectId]);

  // The editor follows the active tab, and marks where its last query was refused.
  useEffect(() => {
    const current = editor.current;
    if (!current) return;
    current.setDoc(tab.sql);
    const position = tab.error?.position;
    current.mark(position ? (tab.details?.offset ?? 0) + position.offset : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on tab switch or a new error
  }, [editor, loaded, activeTabId, tab.error]);

  const explorer = useMemo(
    () => buildExplorer(session?.tables ?? [], model),
    [session?.tables, model],
  );

  const run = () => {
    const target = editor.current?.runTarget();
    void store.getState().run(target);
    setBottom("results");
  };

  const onPageKeyDown = (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !running && ready) {
      event.preventDefault();
      run();
    }
  };

  const error = tab.error;
  const result = tab.result;
  const about = running ?? error ?? result;
  const announcement =
    notice && notice.about === about
      ? notice.text
      : running
        ? "Running the query…"
        : error
          ? `${error.code === "SQL_SYNTAX" ? "Syntax error" : "The query didn't run"}: ${error.message}`
          : result && session
            ? `Query finished: ${resultSummary(result, session.limits.maxRows, session.limits.maxBytes)}`
            : "";

  const sizes = {
    "--ws-explorer": `${explorerPct}%`,
    "--ws-editor": `${editorPct}%`,
  } as CSSProperties;
  const status = tab.details?.status ?? null;
  const tabRunning = runningTabId === tab.id;

  return (
    <div className={PAGE_COLUMN}>
      <AppHeader variant="worksheet" session={appSession} navigate={navigate} />
      {/* The page owns its scroll areas, so the keyboard shortcut is caught at its root. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <main className="flex min-h-0 flex-1 flex-col" style={sizes} onKeyDown={onPageKeyDown}>
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-sf-divider bg-surface px-3 py-2 sm:px-4">
          <a
            href={`/projects/${projectId}`}
            onClick={(event) => {
              event.preventDefault();
              navigate(`/projects/${projectId}`);
            }}
            className={`inline-flex items-center gap-1 rounded text-sm text-muted-foreground hover:text-ink ${focusRing}`}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Editor
          </a>
          <h1 className="text-base font-semibold">SQL Worksheet</h1>
          <p
            data-testid="schema-context"
            className="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-sf-divider bg-sf-surface-muted px-2 py-1 text-xs text-ink"
          >
            <Database aria-hidden="true" className="size-3.5 text-sf-blue-text" />
            <span className="sr-only">Schema: </span>
            <span className="max-w-48 truncate font-medium">{projectName}</span>
            {session ? (
              <span className="text-muted-foreground">· revision {session.revision}</span>
            ) : null}
          </p>
          <p className="text-xs text-muted-foreground">
            {ready
              ? `Read-only, temporary sandbox database. Ends in ${minutes ?? 15} ${minutes === 1 ? "minute" : "minutes"}.`
              : "Read-only queries on the saved revision."}
          </p>
          <span className="ml-auto flex items-center gap-2">
            <button
              type="button"
              className={`${buttonClass} md:hidden`}
              aria-expanded={explorerOpen}
              aria-controls="ws-explorer"
              onClick={() => setExplorerOpen((open) => !open)}
            >
              <PanelLeft aria-hidden="true" className="size-4" />
              Objects
            </button>
            {ready ? (
              <button
                type="button"
                className={buttonClass}
                onClick={() => void store.getState().end()}
              >
                End session
              </button>
            ) : null}
          </span>
        </div>

        <div role="status" aria-live="polite" className="empty:hidden">
          {phase === "starting" ? (
            <p className="flex items-center gap-2 border-b border-sf-divider px-4 py-2 text-sm">
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
              Starting the worksheet session…
            </p>
          ) : phase === "failed" || phase === "ended" ? (
            <p className="border-b border-sf-divider bg-sf-surface-muted px-4 py-2 text-sm">
              {message}
            </p>
          ) : null}
        </div>
        {phase === "failed" || phase === "ended" ? (
          <div className="border-b border-sf-divider bg-sf-surface-muted px-4 pb-2">
            <button
              type="button"
              className={primaryClass}
              onClick={() => void store.getState().openWorksheet(projectId)}
            >
              Start a new session
            </button>
          </div>
        ) : null}

        <div ref={body} className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div
            id="ws-explorer"
            className={`${explorerOpen ? "flex" : "hidden"} max-h-64 min-h-0 shrink-0 flex-col border-b border-sf-divider md:flex md:max-h-none md:w-[var(--ws-explorer)] md:border-b-0`}
          >
            {session ? (
              <ObjectExplorer
                schemaName={projectName}
                tables={explorer}
                onInsert={(text) => {
                  if (editor.current) editor.current.insert(text);
                  else store.getState().setSql(`${tab.sql}${text}`);
                }}
              />
            ) : (
              <p className="p-3 text-sm text-muted-foreground">
                {phase === "starting" ? "Loading objects…" : "Objects appear once a session runs."}
              </p>
            )}
          </div>
          <div className="hidden md:block">
            <Splitter
              label="Resize the object explorer"
              orientation="vertical"
              value={explorerPct}
              min={12}
              max={45}
              onChange={setExplorerPct}
              container={() => body.current}
              controls="ws-explorer"
            />
          </div>

          <div ref={right} className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-col border-b border-sf-divider bg-sf-surface-muted">
              <WorksheetTabs
                tabs={tabs}
                activeId={activeTabId}
                runningId={runningTabId}
                onSelect={(id) => store.getState().selectTab(id)}
                onNew={() => store.getState().newTab()}
                onRename={(id, title) => store.getState().renameTab(id, title)}
                onClose={(id) => store.getState().closeTab(id)}
              />
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-sf-divider bg-background px-3 py-1.5">
              {running ? (
                <button
                  type="button"
                  className={primaryClass}
                  onClick={() => void store.getState().cancel()}
                >
                  <Square aria-hidden="true" className="size-3.5" />
                  Cancel
                </button>
              ) : (
                <button type="button" className={primaryClass} disabled={!ready} onClick={run}>
                  <Play aria-hidden="true" className="size-3.5" />
                  Run
                </button>
              )}
              <span className="text-xs text-muted-foreground">
                <kbd className="font-sans">Ctrl</kbd>/<kbd className="font-sans">⌘</kbd>+
                <kbd className="font-sans">Enter</kbd> runs the selection or the statement at the
                cursor.
              </span>
            </div>
            <div
              id={EDITOR_PANEL_ID}
              role="tabpanel"
              aria-labelledby={tabId(tab.id)}
              className="relative flex h-[var(--ws-editor)] min-h-24 shrink-0 flex-col"
            >
              <div ref={setHost} data-testid="sql-editor" className="min-h-0 flex-1" />
              {session && !loaded ? (
                <p className="absolute inset-0 p-4 text-sm text-muted-foreground">
                  Loading the editor…
                </p>
              ) : null}
              {!session ? (
                <p className="absolute inset-0 p-4 text-sm text-muted-foreground">
                  {phase === "starting"
                    ? "The editor opens once the session is ready."
                    : "Start a session to edit and run queries."}
                </p>
              ) : null}
            </div>
            <Splitter
              label="Resize the editor and results"
              orientation="horizontal"
              value={editorPct}
              min={15}
              max={80}
              onChange={setEditorPct}
              container={() => right.current}
              controls={EDITOR_PANEL_ID}
            />

            <div className="flex min-h-0 flex-1 flex-col bg-background">
              <div
                role="tablist"
                aria-label="Query output"
                className="flex shrink-0 gap-1 border-b border-sf-divider px-2"
              >
                {BOTTOM_TABS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    id={`ws-out-${key}`}
                    aria-selected={bottom === key}
                    aria-controls="ws-out-panel"
                    tabIndex={bottom === key ? 0 : -1}
                    onClick={() => setBottom(key)}
                    onKeyDown={(event) => {
                      const index = BOTTOM_TABS.findIndex(([k]) => k === key);
                      const step =
                        event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                      if (!step) return;
                      event.preventDefault();
                      const next =
                        BOTTOM_TABS[(index + step + BOTTOM_TABS.length) % BOTTOM_TABS.length]![0];
                      setBottom(next);
                      queueMicrotask(() => document.getElementById(`ws-out-${next}`)?.focus());
                    }}
                    className={`-mb-px h-9 border-b-2 px-3 text-sm ${
                      bottom === key
                        ? "border-primary font-medium text-ink"
                        : "border-transparent text-muted-foreground hover:text-ink"
                    } ${focusRing}`}
                  >
                    {label}
                    {key === "history" && history.length > 0 ? (
                      <span className="ml-1.5 rounded-full bg-muted px-1.5 text-xs">
                        {history.length}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
              <div
                id="ws-out-panel"
                role="tabpanel"
                aria-labelledby={`ws-out-${bottom}`}
                className="flex min-h-0 flex-1 flex-col"
              >
                {bottom === "results" ? (
                  <>
                    {tabRunning ? (
                      <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
                        <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
                        Running the query…
                      </p>
                    ) : error ? (
                      <section
                        aria-label="Query error"
                        className="flex flex-col gap-1 overflow-auto p-4"
                      >
                        <p className="text-sm font-medium text-error">
                          {error.code === "SQL_SYNTAX" ? "Syntax error" : "The query didn't run"}
                          {error.position
                            ? ` (line ${error.position.line}, column ${error.position.column})`
                            : ""}
                        </p>
                        <p className="text-sm text-ink">{error.message}</p>
                      </section>
                    ) : result ? (
                      <ResultsGrid
                        key={result.queryId}
                        result={result}
                        onAnnounce={(text) => setNotice({ text, about: result })}
                      />
                    ) : (
                      <p className="p-4 text-sm text-muted-foreground">
                        Run a query to see its results here. Double-click a table in the explorer to
                        start with <code className="font-mono">SELECT * … LIMIT 100</code>.
                      </p>
                    )}
                    <div className="mt-auto">
                      <StatusBar
                        status={status}
                        result={tabRunning || error ? null : result}
                        durationMs={tab.details?.durationMs ?? null}
                        maxRows={session?.limits.maxRows ?? 0}
                        maxBytes={session?.limits.maxBytes ?? 0}
                        fileName={`${fileSafe(projectName)}-${fileSafe(tab.title)}.csv`}
                      />
                    </div>
                  </>
                ) : bottom === "details" ? (
                  <QueryDetailsView tab={tab} limits={session?.limits ?? null} />
                ) : (
                  <HistoryList history={history} onReopen={(id) => store.getState().reopen(id)} />
                )}
              </div>
            </div>
          </div>
        </div>
        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </main>
    </div>
  );
}
