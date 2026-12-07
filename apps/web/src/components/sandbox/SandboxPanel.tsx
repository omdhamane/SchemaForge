/**
 * The sandbox panel (feature 005, T049; FR-020 – FR-024a, FR-050, FR-051, contracts/editor-ui.md
 * §2): the run's revision, a status badge in a polite live region, its times, a Cancel button
 * while it is queued or running, and the Result, Log, Script and History tabs. Also the
 * unsaved-changes question before a run, and the refusal dialogs.
 */
import { dataGridStore } from "@/app/data/store";
import { placeOfRow, rowIdForLine } from "@/app/data/scriptRows";
import { useEditor } from "@/app/store";
import { CircleAlert, Info, MessageSquare } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useStore } from "zustand";
import type { RunState, RunStore } from "@/app/sandbox/runStore";
import type { RunDetail } from "@/app/sandbox/sandboxApi";
import type { DirtyChoice, SandboxController } from "@/app/sandbox/sandboxController";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { RunHistory } from "./RunHistory";
import { StatusBadge } from "./StatusBadge";

export { StatusBadge } from "./StatusBadge";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const buttonClass = `inline-flex h-8 items-center rounded-md border border-input bg-background px-3 text-sm font-medium ${focusRing}`;

type Table = NonNullable<RunDetail["result"]>["tables"][number];
type LogEntry = RunDetail["log"][number];

export const TRUNCATED = "Log truncated at 64 KiB";

const time = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleTimeString() : "—";

function duration(run: RunDetail): string | null {
  if (!run.startedAt || !run.finishedAt) return null;
  const ms = Date.parse(run.finishedAt) - Date.parse(run.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? `${(ms / 1000).toFixed(1)} s` : null;
}

// ---- Tabs (WAI-ARIA tabs pattern: arrow keys, Home and End move between tabs) -------------------

type TabId = "result" | "log" | "script" | "history";
const RUN_TABS: Array<{ id: TabId; label: string }> = [
  { id: "result", label: "Result" },
  { id: "log", label: "Log" },
  { id: "script", label: "Script" },
  { id: "history", label: "History" },
];
const HISTORY_ONLY: Array<{ id: TabId; label: string }> = [{ id: "history", label: "History" }];

function TabList({
  tabs,
  selected,
  onSelect,
}: {
  tabs: Array<{ id: TabId; label: string }>;
  selected: TabId;
  onSelect(tab: TabId): void;
}) {
  const TABS = tabs;
  const refs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const onKeyDown = (event: KeyboardEvent) => {
    const index = TABS.findIndex((tab) => tab.id === selected);
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % TABS.length
        : event.key === "ArrowLeft"
          ? (index + TABS.length - 1) % TABS.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? TABS.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    const id = TABS[next]!.id;
    onSelect(id);
    refs.current[id]?.focus();
  };
  return (
    <div role="tablist" aria-label="Run details" className="flex gap-1 border-b border-border">
      {TABS.map((tab) => (
        <button
          key={tab.id}
          ref={(element) => {
            refs.current[tab.id] = element;
          }}
          type="button"
          role="tab"
          id={`sandbox-tab-${tab.id}`}
          aria-selected={selected === tab.id}
          aria-controls={`sandbox-panel-${tab.id}`}
          tabIndex={selected === tab.id ? 0 : -1}
          onClick={() => onSelect(tab.id)}
          onKeyDown={onKeyDown}
          className={`-mb-px border-b-2 px-3 py-1.5 text-sm font-medium ${focusRing} ${
            selected === tab.id
              ? "border-link text-ink"
              : "border-transparent text-muted-foreground"
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function TabPanel({ id, selected, children }: { id: TabId; selected: TabId; children: ReactNode }) {
  return (
    <div
      role="tabpanel"
      id={`sandbox-panel-${id}`}
      aria-labelledby={`sandbox-tab-${id}`}
      hidden={selected !== id}
      tabIndex={0}
      className={`pt-3 ${focusRing}`}
    >
      {selected === id ? children : null}
    </div>
  );
}

// ---- Result ------------------------------------------------------------------------------------

const cell = "border-b border-border px-2 py-1 text-left align-top";

function ObjectTable({
  caption,
  head,
  rows,
}: {
  caption: string;
  head: string[];
  rows: ReactNode[][];
}) {
  return (
    <table className="mt-2 w-full border-collapse text-sm">
      <caption className="text-left text-xs font-semibold text-muted-foreground">{caption}</caption>
      <thead>
        <tr>
          {head.map((name) => (
            <th key={name} scope="col" className={`${cell} font-semibold`}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td className={cell} colSpan={head.length}>
              None
            </td>
          </tr>
        ) : (
          rows.map((row, i) => (
            <tr key={i}>
              {row.map((value, j) => (
                <td key={j} className={cell}>
                  {value}
                </td>
              ))}
            </tr>
          ))
        )}
      </tbody>
    </table>
  );
}

const ACTION: Record<string, string> = {
  noAction: "no action",
  restrict: "restrict",
  cascade: "cascade",
  setNull: "set null",
  setDefault: "set default",
};

function ResultTable({ table }: { table: Table }) {
  return (
    <details className="rounded-md border border-border p-2" open>
      <summary className={`cursor-pointer font-medium ${focusRing}`}>
        Table {table.name}, {table.columns.length}{" "}
        {table.columns.length === 1 ? "column" : "columns"}
        {table.rows ? `, ${table.rows.total} ${table.rows.total === 1 ? "row" : "rows"}` : ""}
      </summary>
      <ObjectTable
        caption={`Columns of ${table.name}`}
        head={["Name", "Type", "Nullable", "Default", "Identity"]}
        rows={table.columns.map((c) => [
          c.name,
          c.type,
          c.nullable ? "yes" : "no",
          c.default ?? "—",
          c.identity ?? "—",
        ])}
      />
      <ObjectTable
        caption={`Constraints of ${table.name}`}
        head={["Name", "Kind", "Columns", "References"]}
        rows={table.constraints.map((c) => [
          c.name,
          c.kind,
          c.columns.join(", "),
          c.references
            ? `${c.references.table} (${c.references.columns.join(", ")}), on delete ${ACTION[c.references.onDelete] ?? c.references.onDelete}, on update ${ACTION[c.references.onUpdate] ?? c.references.onUpdate}`
            : "—",
        ])}
      />
      <ObjectTable
        caption={`Indexes of ${table.name}`}
        head={["Name", "Columns", "Unique"]}
        rows={table.indexes.map((i) => [i.name, i.columns.join(", "), i.unique ? "yes" : "no"])}
      />
      {table.rows ? (
        // Feature 010 (FR-041, FR-042): the rows PostgreSQL stored.
        <ObjectTable
          caption={`Stored rows of ${table.name}${
            table.rows.total > table.rows.values.length
              ? ` (showing ${table.rows.values.length} of ${table.rows.total})`
              : ` (${table.rows.total} ${table.rows.total === 1 ? "row" : "rows"})`
          }`}
          head={table.rows.columns}
          rows={table.rows.values.map((row) => row.map((value) => value ?? "NULL"))}
        />
      ) : null}
    </details>
  );
}

function ResultView({ run }: { run: RunDetail }) {
  return (
    <div className="flex flex-col gap-3">
      {run.warnings.length > 0 && (
        <section aria-label="Warnings">
          <p className="text-sm font-medium">Warnings from generating the script:</p>
          <ul className="list-disc pl-5 text-sm">
            {run.warnings.map((issue, i) => (
              <li key={i}>{issue.message}</li>
            ))}
          </ul>
        </section>
      )}
      {run.status !== "succeeded" ? (
        <p className="text-sm text-muted-foreground">The result appears when the run succeeds.</p>
      ) : !run.result || run.result.tables.length === 0 ? (
        <p className="text-sm">The script created no tables.</p>
      ) : (
        run.result.tables.map((table) => (
          <ResultTable key={`${table.schema}.${table.name}`} table={table} />
        ))
      )}
    </div>
  );
}

// ---- Log ---------------------------------------------------------------------------------------

const KIND: Record<LogEntry["kind"], { label: string; icon: ReactNode; className: string }> = {
  timeline: {
    label: "Step",
    icon: <Info aria-hidden="true" className="size-4" />,
    className: "text-muted-foreground",
  },
  notice: {
    label: "Notice",
    icon: <MessageSquare aria-hidden="true" className="size-4" />,
    className: "text-link",
  },
  error: {
    label: "Error",
    icon: <CircleAlert aria-hidden="true" className="size-4" />,
    className: "text-error",
  },
};

function LogView({ log, onLine }: { log: LogEntry[]; onLine(line: number): void }) {
  if (log.length === 0) return <p className="text-sm text-muted-foreground">No log entries yet.</p>;
  return (
    <ol aria-label="Run log" className="flex flex-col gap-2 text-sm">
      {log.map((entry, i) =>
        entry.kind === "timeline" && entry.message === TRUNCATED ? (
          <li key={i} className="font-medium">
            Log truncated at 64 KiB.
          </li>
        ) : (
          <li
            key={i}
            id={`sandbox-log-${i}`}
            tabIndex={-1}
            className={`rounded-md border border-border p-2 ${focusRing}`}
          >
            <div className="flex items-center gap-2">
              <time dateTime={entry.at} className="text-muted-foreground">
                {time(entry.at)}
              </time>
              <span
                className={`inline-flex items-center gap-1 font-medium ${KIND[entry.kind].className}`}
              >
                {KIND[entry.kind].icon}
                {KIND[entry.kind].label}
              </span>
              {entry.sqlState ? (
                <span className="text-muted-foreground">SQLSTATE {entry.sqlState}</span>
              ) : null}
            </div>
            <p className="mt-1 break-words">{entry.message}</p>
            {entry.detail ? (
              <p className="mt-1 break-words text-muted-foreground">Detail: {entry.detail}</p>
            ) : null}
            {entry.hint ? (
              <p className="mt-1 break-words text-muted-foreground">Hint: {entry.hint}</p>
            ) : null}
            {entry.line ? (
              <button
                type="button"
                onClick={() => onLine(entry.line!)}
                className={`mt-1 text-link underline ${focusRing}`}
              >
                Line {entry.line}
                {entry.column ? `, column ${entry.column}` : ""}
              </button>
            ) : null}
          </li>
        ),
      )}
    </ol>
  );
}

// ---- Script ------------------------------------------------------------------------------------

function ScriptView({
  run,
  script,
  line,
}: {
  run: RunDetail;
  script: string | null;
  line: number | null;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (line === null) return;
    document.getElementById(`sandbox-line-${line}`)?.focus();
  }, [line, script]);
  if (script === null) return <p className="text-sm text-muted-foreground">Loading the script…</p>;
  const lines = script.replace(/\n$/, "").split("\n");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span>{run.scriptBytes.toLocaleString()} bytes</span>
        <span className="break-all text-muted-foreground">SHA-256 {run.scriptSha256}</span>
        <button
          type="button"
          className={`${buttonClass} ml-auto`}
          onClick={() => {
            void navigator.clipboard?.writeText(script).then(() => setCopied(true));
          }}
        >
          Copy script
        </button>
        <span role="status" aria-live="polite" className="text-sm text-success">
          {copied ? "Copied" : ""}
        </span>
      </div>
      <pre
        aria-label="Script text"
        // A scrolling region must be reachable by keyboard (axe scrollable-region-focusable).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className={`max-h-96 overflow-auto rounded-md bg-sf-surface-muted p-2 font-mono text-xs text-ink ${focusRing}`}
      >
        {lines.map((text, i) => (
          <span
            key={i}
            id={`sandbox-line-${i + 1}`}
            tabIndex={-1}
            className={`block ${line === i + 1 ? "bg-surface outline-1 outline-error" : ""}`}
          >
            <span
              aria-hidden="true"
              className="inline-block w-10 pr-2 text-right text-muted-foreground select-none"
            >
              {i + 1}
            </span>
            {text}
            {"\n"}
          </span>
        ))}
      </pre>
    </div>
  );
}

// ---- Refusals ----------------------------------------------------------------------------------

export function refusalText(refusal: NonNullable<RunState["refusal"]>): {
  title: string;
  message: string;
} {
  switch (refusal.kind) {
    case "unavailable":
      return {
        title: "The sandbox can't be reached",
        message: "SchemaForge can't be reached right now. Try again shortly.",
      };
    case "notFound":
      return { title: "Run not found", message: "This run doesn't exist, or it isn't yours." };
    case "signedOut":
      return {
        title: "Sign in again",
        message: "Your session has ended. Sign in again to run in the sandbox.",
      };
    case "expired":
      return { title: "This run has expired", message: "Runs are kept for 24 hours." };
    default:
      break;
  }
  switch (refusal.code) {
    case "MODEL_INVALID":
      return {
        title: "Can't run this revision",
        message: "This revision has errors. Fix them before running it.",
      };
    case "SANDBOX_UNAVAILABLE":
      return {
        title: "The sandbox can't run this now",
        message: "The sandbox can't prepare this run right now. Try again later.",
      };
    case "SANDBOX_BUSY":
      return {
        title: "The sandbox is busy",
        message: `The sandbox is busy. Try again${refusal.retryAfterSeconds ? ` in ${refusal.retryAfterSeconds} seconds` : " shortly"}.`,
      };
    case "RUN_QUOTA":
      return { title: "You can't start a run yet", message: refusal.message };
    case "PROJECT_ARCHIVED":
      return {
        title: "This schema is archived",
        message: "Restore the schema to run it in the sandbox.",
      };
    default:
      return { title: "Can't run this revision", message: refusal.message };
  }
}

function RefusalDialog({
  refusal,
  onClose,
}: {
  refusal: NonNullable<RunState["refusal"]>;
  onClose(): void;
}) {
  const { title, message } = refusalText(refusal);
  const issues = refusal.kind === "refused" ? (refusal.issues ?? []) : [];
  return (
    <AlertDialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <AlertDialogContent onCloseAutoFocus={(event) => event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{message}</AlertDialogDescription>
        </AlertDialogHeader>
        {issues.length > 0 && (
          <ul aria-label="Issues" className="list-disc pl-5 text-sm">
            {issues.map((issue, i) => (
              <li key={i}>
                <span className={issue.severity === "error" ? "text-error" : "text-warning"}>
                  {issue.severity === "error" ? "Error" : "Warning"}
                </span>{" "}
                {issue.message}
              </li>
            ))}
          </ul>
        )}
        <AlertDialogFooter>
          <AlertDialogAction className={focusRing} onClick={onClose}>
            OK
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** "Your latest changes aren't saved." with Save and run (first focused), Run saved revision, Cancel. */
export function UnsavedRunDialog({
  open,
  onAnswer,
}: {
  open: boolean;
  onAnswer(choice: DirtyChoice): void;
}) {
  const saveAndRun = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog open={open} onOpenChange={(next) => (next ? undefined : onAnswer("cancel"))}>
      <AlertDialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          saveAndRun.current?.focus();
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Run the saved revision?</AlertDialogTitle>
          <AlertDialogDescription>
            Your latest changes aren&apos;t saved. The sandbox runs the last saved revision.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction
            ref={saveAndRun}
            className={focusRing}
            onClick={() => onAnswer("saveAndRun")}
          >
            Save and run
          </AlertDialogAction>
          <AlertDialogAction
            variant="outline"
            className={focusRing}
            onClick={() => onAnswer("runSaved")}
          >
            Run saved revision
          </AlertDialogAction>
          <AlertDialogCancel className={focusRing} onClick={() => onAnswer("cancel")}>
            Cancel
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** One run's times and tabs; keyed by the run, so a new run starts on the Result tab. */
function RunBody({
  run,
  runs,
  refusal,
  script,
  history,
  onOpenRun,
}: {
  run: RunDetail;
  runs: RunStore;
  refusal: RunState["refusal"];
  script: string | null;
  history: RunState["history"];
  onOpenRun(runId: string): void;
}) {
  const [tab, setTab] = useState<TabId>("result");
  const [line, setLine] = useState<number | null>(null);
  const select = (next: TabId) => {
    setTab(next);
    if (next === "script") void runs.getState().loadScript();
    if (next === "history") void runs.getState().loadHistory(run.projectId);
  };
  const firstError = run.log.findIndex((entry) => entry.kind === "error");
  // Feature 010 (FR-042): an error in an INSERT names its row; the script tells which one.
  const errorLine = firstError >= 0 ? run.log[firstError]!.line : undefined;
  useEffect(() => {
    if (run.status === "failed" && errorLine) void runs.getState().loadScript();
  }, [run.status, errorLine, runs]);
  const model = useEditor((s) => s.model);
  const rowId = script && errorLine ? rowIdForLine(script, errorLine) : null;
  const place = rowId ? placeOfRow(model, rowId) : null;

  return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-sm sm:grid-cols-[auto_1fr_auto_1fr]">
        <dt className="text-muted-foreground">Queued</dt>
        <dd>{time(run.queuedAt)}</dd>
        <dt className="text-muted-foreground">Started</dt>
        <dd>{time(run.startedAt)}</dd>
        <dt className="text-muted-foreground">Finished</dt>
        <dd>{time(run.finishedAt)}</dd>
        <dt className="text-muted-foreground">Duration</dt>
        <dd>{duration(run) ?? "—"}</dd>
      </dl>
      {run.status === "failed" && firstError >= 0 && (
        <p className="text-sm">
          <button
            type="button"
            className={`text-error underline ${focusRing}`}
            onClick={() => {
              setTab("log");
              queueMicrotask(() => document.getElementById(`sandbox-log-${firstError}`)?.focus());
            }}
          >
            {run.log[firstError]!.message}
          </button>
          {run.log[firstError]!.detail ? (
            <span className="block text-muted-foreground">{run.log[firstError]!.detail}</span>
          ) : null}
          {place ? (
            <span className="mt-1 flex flex-wrap items-center gap-2">
              <span>
                In row {place.row} of table {place.tableName}.
              </span>
              <button
                type="button"
                className={`min-h-6 rounded border border-input px-2 text-ink hover:bg-muted ${focusRing}`}
                onClick={() => dataGridStore.getState().open(place.tableId, { rowId: rowId! })}
              >
                Go to row
              </button>
            </span>
          ) : null}
        </p>
      )}
      {refusal && <p className="text-sm text-error">{refusalText(refusal).message}</p>}
      <TabList tabs={RUN_TABS} selected={tab} onSelect={select} />
      <TabPanel id="result" selected={tab}>
        <ResultView run={run} />
      </TabPanel>
      <TabPanel id="log" selected={tab}>
        <LogView
          log={run.log}
          onLine={(number) => {
            setLine(number);
            select("script");
          }}
        />
      </TabPanel>
      <TabPanel id="script" selected={tab}>
        <ScriptView run={run} script={script} line={line} />
      </TabPanel>
      <TabPanel id="history" selected={tab}>
        <RunHistory history={history} onOpen={onOpenRun} />
      </TabPanel>
    </>
  );
}

/** The panel opened with "Sandbox runs…": only the History tab, until a run is opened. */
function HistoryBody({
  history,
  onOpenRun,
}: {
  history: RunState["history"];
  onOpenRun(runId: string): void;
}) {
  return (
    <>
      <TabList tabs={HISTORY_ONLY} selected="history" onSelect={() => undefined} />
      <TabPanel id="history" selected="history">
        <RunHistory history={history} onOpen={onOpenRun} />
      </TabPanel>
    </>
  );
}

// ---- The panel ---------------------------------------------------------------------------------

export function SandboxPanel({
  controller,
  runs,
}: {
  controller: SandboxController;
  runs: RunStore;
}) {
  const open = useStore(controller, (s) => s.open);
  const asking = useStore(controller, (s) => s.askingAboutChanges);
  const saveFailed = useStore(controller, (s) => s.saveFailed);
  const run = useStore(runs, (s) => s.run);
  const refusal = useStore(runs, (s) => s.refusal);
  const script = useStore(runs, (s) => s.script);
  const history = useStore(runs, (s) => s.history);
  const cancelling = useStore(runs, (s) => s.cancelling);
  const view = useStore(controller, (s) => s.view);
  const close = () => controller.getState().close();
  const openRun = (runId: string) => controller.getState().openRun(runId);
  const unfinished = run?.status === "queued" || run?.status === "running";

  return (
    <>
      <UnsavedRunDialog
        open={asking}
        onAnswer={(choice) => void controller.getState().answer(choice)}
      />
      {open && saveFailed && (
        <RefusalDialog
          refusal={{
            kind: "refused",
            code: "SAVE_FAILED",
            message: "Your changes couldn't be saved, so nothing was run.",
          }}
          onClose={close}
        />
      )}
      {open && !saveFailed && refusal && !run && (
        <RefusalDialog refusal={refusal} onClose={close} />
      )}
      <Dialog
        open={open && !saveFailed && (run !== null || refusal === null)}
        onOpenChange={(next) => (next ? undefined : close())}
      >
        <DialogContent
          className="max-h-[85vh] overflow-y-auto sm:max-w-3xl"
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <div className="flex flex-col gap-1 pr-8">
            <DialogTitle tabIndex={-1}>Sandbox</DialogTitle>
            <DialogDescription>
              {run
                ? `Revision ${run.revision}`
                : view === "history"
                  ? "Runs of this schema in the last 24 hours"
                  : "Preparing the run…"}
            </DialogDescription>
          </div>
          <div className="flex items-center gap-3">
            <div role="status" aria-live="polite" className="flex items-center gap-2">
              {run ? <StatusBadge run={run} /> : null}
            </div>
            {unfinished && (
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void runs.getState().cancel()}
                className={`${buttonClass} disabled:opacity-60`}
              >
                Cancel run
              </button>
            )}
          </div>
          {run ? (
            <RunBody
              key={run.id}
              run={run}
              runs={runs}
              refusal={refusal}
              script={script}
              history={history}
              onOpenRun={openRun}
            />
          ) : view === "history" && !refusal ? (
            <HistoryBody history={history} onOpenRun={openRun} />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
