/**
 * "Generate SQL" dialog (feature 003, FR-002 – FR-005; contracts/editor-sql-export.md).
 *
 * States: requesting, preview (script, Copy, Download, warnings), refused (every issue, each
 * activating its element), unavailable (explanation and Try again). Focus moves into the dialog on
 * open, is trapped while it is open, and returns to the invoking control on close.
 */
import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { elementName } from "@/app/sqlExport/elementName";
import { sqlFileName } from "@/app/sqlExport/fileName";
import type { SqlExportStore } from "@/app/sqlExport/store";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { Model } from "@/domain/model";
import type { Issue } from "@/domain/validation/engine";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export interface SqlExportDialogProps {
  store: SqlExportStore;
  /** Selects and reveals an issue's element (feature 001 FR-071). */
  onActivateIssue(issue: Issue): void;
}

/** Saves `sql` as a UTF-8 file with exactly the same bytes (no BOM, no newline conversion). */
function download(sql: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([sql], { type: "application/sql;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function IssueText({ issue, model }: { issue: Issue; model: Model | null }) {
  return (
    <>
      <span className="font-mono text-xs text-muted-foreground">{issue.code}</span>{" "}
      <span className="text-ink">{issue.message}</span>
      {model ? <span className="text-muted-foreground"> — {elementName(model, issue)}</span> : null}
    </>
  );
}

function Warnings({ store }: { store: SqlExportStore }) {
  const warnings = useStore(store, (s) => s.warnings);
  const model = useStore(store, (s) => s.model);
  if (warnings.length === 0) return null;
  return (
    <section aria-labelledby="sql-export-warnings" className="text-sm">
      <h3 id="sql-export-warnings" className="font-semibold text-ink">
        {warnings.length === 1 ? "1 warning" : `${warnings.length} warnings`}
      </h3>
      <ul aria-label="Warnings" className="max-h-24 overflow-y-auto">
        {warnings.map((w) => (
          <li key={`${w.code}-${w.targetId}`}>
            <IssueText issue={w} model={model} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Refused({
  store,
  onActivateIssue,
}: {
  store: SqlExportStore;
  onActivateIssue(issue: Issue): void;
}) {
  const issues = useStore(store, (s) => s.issues);
  const message = useStore(store, (s) => s.message);
  const model = useStore(store, (s) => s.model);
  const firstRef = useRef<HTMLButtonElement>(null);
  const errors = issues.filter((i) => i.severity === "error").length;

  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  if (issues.length === 0) {
    return <p className="text-sm text-ink">{message}</p>;
  }
  return (
    <section aria-labelledby="sql-export-refused" className="flex min-h-0 flex-col gap-2">
      <h3 id="sql-export-refused" className="text-sm font-semibold text-ink">
        SQL can&apos;t be generated: {errors === 1 ? "1 error" : `${errors} errors`}
      </h3>
      <ul aria-label="Issues" className="max-h-[50vh] overflow-y-auto">
        {issues.map((issue, index) => (
          <li key={`${issue.code}-${issue.targetId}`}>
            <button
              type="button"
              ref={index === 0 ? firstRef : undefined}
              onClick={() => onActivateIssue(issue)}
              className={`w-full rounded px-2 py-1 text-left text-sm hover:bg-muted ${focusRing}`}
            >
              <span className="mr-1 font-semibold">
                {issue.severity === "error" ? "Error" : "Warning"}:
              </span>
              <IssueText issue={issue} model={model} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Unavailable({ store }: { store: SqlExportStore }) {
  const retryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    retryRef.current?.focus();
  }, []);
  return (
    <>
      <div role="alert" className="text-sm">
        <p className="font-semibold text-ink">SQL export is temporarily unavailable.</p>
        <p className="text-muted-foreground">
          Your model is unchanged. Editing and saving still work.
        </p>
      </div>
      <div className="flex justify-end">
        <Button
          ref={retryRef}
          type="button"
          className={focusRing}
          onClick={() => void store.getState().retry()}
        >
          Try again
        </Button>
      </div>
    </>
  );
}

function Preview({ store }: { store: SqlExportStore }) {
  const sql = useStore(store, (s) => s.sql);
  const hasTables = useStore(store, (s) => s.hasTables);
  const fileName = useStore(store, (s) => s.fileName);
  const [announcement, setAnnouncement] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sql);
      setAnnouncement("SQL copied");
    } catch {
      setAnnouncement("Couldn't copy. Select the text and copy it manually.");
    }
  };

  return (
    <>
      {hasTables ? null : (
        <p className="text-sm text-muted-foreground">This model has no tables.</p>
      )}
      <label htmlFor="sql-export-script" className="sr-only">
        Generated SQL
      </label>
      <textarea
        id="sql-export-script"
        ref={textareaRef}
        readOnly
        value={sql}
        spellCheck={false}
        wrap="off"
        className={`h-[50vh] w-full resize-none rounded-md border border-border bg-muted p-3 font-mono text-xs text-ink ${focusRing}`}
      />
      <Warnings store={store} />
      <div className="flex items-center justify-end gap-2">
        <p role="status" aria-live="polite" className="mr-auto text-sm text-muted-foreground">
          {announcement}
        </p>
        <Button type="button" variant="outline" className={focusRing} onClick={() => void copy()}>
          Copy
        </Button>
        <Button
          type="button"
          className={focusRing}
          onClick={() => download(sql, sqlFileName(fileName))}
        >
          Download
        </Button>
      </div>
    </>
  );
}

export function SqlExportDialog({ store, onActivateIssue }: SqlExportDialogProps) {
  const status = useStore(store, (s) => s.status);
  const open = status !== "idle";

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : store.getState().close())}>
      <DialogContent
        className="max-h-[90vh] sm:max-w-3xl"
        onOpenAutoFocus={(event) => {
          // The active view focuses its own first control (the script, an issue, Try again).
          event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          // Focus goes back to the invoking control, or, after an issue was activated, stays
          // with the element the editor focused for it.
          event.preventDefault();
          const target = store.getState().returnFocus;
          if (target?.isConnected) target.focus();
        }}
      >
        <DialogTitle className="text-base font-semibold text-ink">Generate SQL</DialogTitle>
        <DialogDescription className="text-muted-foreground">
          PostgreSQL 17 script for the model as it is now. SchemaForge never runs it.
        </DialogDescription>
        {status === "requesting" ? (
          <p role="status" className="text-sm text-ink">
            Generating SQL…
          </p>
        ) : null}
        {status === "preview" ? <Preview store={store} /> : null}
        {status === "refused" ? <Refused store={store} onActivateIssue={onActivateIssue} /> : null}
        {status === "unavailable" ? <Unavailable store={store} /> : null}
      </DialogContent>
    </Dialog>
  );
}
