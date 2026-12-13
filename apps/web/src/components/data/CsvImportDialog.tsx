/**
 * "Import CSV" (feature 011; FR-001 – FR-005, FR-020; spec US1). Choose a file, check the header
 * mapping (matched by name), see the rows with each cell's problems from the existing data checks,
 * then append or replace. Nothing is uploaded; the import is one data command (one undo step).
 */
import { useId, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { dataGridStore } from "@/app/data/store";
import { useEditor, useEditorStoreApi } from "@/app/store";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { apply } from "@/domain/commands/core";
import { importRows, rowsOf, type ImportedValues } from "@/domain/commands/dataCommands";
import {
  decodeCsv,
  matchHeaders,
  parseCsv,
  type CsvTable,
  type Delimiter,
} from "@/domain/data/csv";
import { createIdFactory } from "@/domain/ids";
import type { Table } from "@/domain/model";
import { createDefaultValidationEngine } from "@/domain/validation/rules";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const primary = `inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60 ${focusRing}`;
const secondary = `inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 text-sm font-medium text-ink hover:bg-muted ${focusRing}`;
const previewEngine = createDefaultValidationEngine();
const SHOWN = 200;

function Body({ table, onDone }: { table: Table; onDone(): void }) {
  const editor = useEditorStoreApi();
  const model = useEditor((s) => s.model);
  const ids = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [delimiter, setDelimiter] = useState<Delimiter | null>(null);
  const [mapping, setMapping] = useState<(number | null)[]>([]);
  const [mode, setMode] = useState<"append" | "replace">("append");
  const [error, setError] = useState<string | null>(null);

  const parsed = useMemo(
    () => (text === null ? null : parseCsv(text, delimiter ?? undefined)),
    [text, delimiter],
  );
  const csv: CsvTable | null = parsed?.ok ? parsed.csv : null;
  const refusal = parsed && !parsed.ok ? parsed.reason : null;

  const onFile = async (file: File) => {
    setError(null);
    const decoded = decodeCsv(new Uint8Array(await file.arrayBuffer()));
    if (!decoded.ok) {
      setText(null);
      setError(decoded.reason);
      return;
    }
    const first = parseCsv(decoded.text);
    setFileName(file.name);
    setText(decoded.text);
    setDelimiter(first.ok ? first.csv.delimiter : null);
    setMapping(
      first.ok
        ? matchHeaders(
            table.columns.map((c) => c.name),
            first.csv.header,
          )
        : [],
    );
  };

  const imported: ImportedValues[] = useMemo(() => {
    if (!csv) return [];
    return csv.rows.map((row) => {
      const values: Record<string, string | null> = {};
      table.columns.forEach((column, i) => {
        const source = mapping[i];
        if (source !== null && source !== undefined) values[column.id] = row[source] ?? null;
      });
      return values;
    });
  }, [csv, mapping, table.columns]);

  // The would-be model, checked with the existing data checks (FR-004).
  const preview = useMemo(() => {
    if (!csv) return null;
    const result = apply({ model, revision: 0 }, importRows(table.id, imported, mode), {
      ids: createIdFactory(),
    });
    if (!result.ok)
      return { refusal: result.reason, problems: new Map<string, string[]>(), count: 0 };
    const rows = rowsOf(result.model, table.id);
    const offset = mode === "replace" ? 0 : rowsOf(model, table.id).length;
    const index = new Map(rows.slice(offset).map((r, i) => [r.id, i]));
    const problems = new Map<string, string[]>();
    let count = 0;
    for (const issue of previewEngine.validate(result.model)) {
      if (issue.targetKind !== "row" || issue.tableId !== table.id) continue;
      const row = index.get(issue.targetId);
      if (row === undefined) continue;
      count++;
      const key = `${row} ${issue.columnId ?? ""}`;
      problems.set(key, [...(problems.get(key) ?? []), issue.message]);
    }
    return { refusal: null, problems, count };
  }, [csv, imported, mode, model, table.id]);

  const doImport = () => {
    const result = editor.getState().dispatch(importRows(table.id, imported, mode));
    if (!result.ok) {
      setError(result.reason);
      return;
    }
    dataGridStore
      .getState()
      .say(`Imported ${imported.length} row${imported.length === 1 ? "" : "s"} from ${fileName}.`);
    onDone();
  };

  return (
    <div className="flex min-h-0 flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={secondary} onClick={() => fileInput.current?.click()}>
          Choose a .csv file…
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void onFile(file);
          }}
        />
        {fileName ? <span className="text-muted-foreground">{fileName}</span> : null}
        {text !== null ? (
          <label className="inline-flex items-center gap-2">
            Delimiter
            <select
              value={delimiter ?? ","}
              onChange={(e) => setDelimiter(e.target.value as Delimiter)}
              className={`h-8 rounded border border-sf-input-border bg-surface px-1 ${focusRing}`}
            >
              <option value=",">Comma (,)</option>
              <option value=";">Semicolon (;)</option>
            </select>
          </label>
        ) : null}
      </div>
      {error || refusal ? (
        <p role="alert" className="font-medium text-error">
          {error ?? refusal}
        </p>
      ) : null}
      {csv ? (
        <>
          <fieldset className="flex flex-col gap-1">
            <legend className="font-semibold text-ink">Columns</legend>
            <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 sm:grid-cols-[auto_1fr_auto_1fr]">
              {table.columns.map((column, i) => (
                <label key={column.id} className="contents">
                  <span className="text-ink">{column.name}</span>
                  <select
                    value={mapping[i] ?? ""}
                    onChange={(e) => {
                      const next = [...mapping];
                      next[i] = e.target.value === "" ? null : Number(e.target.value);
                      setMapping(next);
                    }}
                    className={`h-8 rounded border border-sf-input-border bg-surface px-1 ${focusRing}`}
                  >
                    <option value="">Don't import</option>
                    {csv.header.map((header, h) => (
                      <option key={h} value={h}>
                        {header}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </fieldset>
          <p className="text-muted-foreground" data-testid="csv-summary">
            {csv.rows.length} row{csv.rows.length === 1 ? "" : "s"} ·{" "}
            {preview?.count
              ? `${preview.count} problem${preview.count === 1 ? "" : "s"}`
              : "no problems"}
            {csv.longRows
              ? ` · ${csv.longRows} row${csv.longRows === 1 ? " has" : "s have"} more fields than the header (ignored)`
              : ""}
          </p>
          {preview?.refusal ? (
            <p role="alert" className="font-medium text-error">
              {preview.refusal}
            </p>
          ) : null}
          <div className="max-h-[35vh] overflow-auto rounded-md border border-border">
            <table
              className="w-max min-w-full border-collapse"
              aria-label={`Preview of the rows to import into ${table.name}`}
            >
              <thead className="sticky top-0 bg-muted">
                <tr>
                  <th scope="col" className="px-2 py-1 text-left">
                    #
                  </th>
                  {table.columns.map((c) => (
                    <th key={c.id} scope="col" className="px-2 py-1 text-left">
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {imported.slice(0, SHOWN).map((values, r) => (
                  <tr key={r}>
                    <th
                      scope="row"
                      className="px-2 py-1 text-right font-normal text-muted-foreground"
                    >
                      {r + 1}
                    </th>
                    {table.columns.map((c) => {
                      const problems = [
                        ...(preview?.problems.get(`${r} ${c.id}`) ?? []),
                        ...(preview?.problems.get(`${r} `) ?? []),
                      ];
                      const value = values[c.id];
                      return (
                        <td
                          key={c.id}
                          className={`max-w-48 truncate border-t border-border px-2 py-1 ${problems.length ? "bg-error/5 shadow-[inset_0_0_0_1px_var(--color-error)]" : ""}`}
                          title={problems.join(" ") || undefined}
                          data-problem={problems.length ? "true" : undefined}
                        >
                          {value === undefined ? (
                            <span className="text-muted-foreground">default</span>
                          ) : value === null ? (
                            <span className="italic text-muted-foreground">NULL</span>
                          ) : (
                            value
                          )}
                          {problems.length ? (
                            <span className="sr-only"> ({problems.join(" ")})</span>
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {imported.length > SHOWN ? (
            <p className="text-muted-foreground">Showing the first {SHOWN} rows.</p>
          ) : null}
          <fieldset className="flex flex-wrap gap-4">
            <legend className="mb-1 font-semibold text-ink">Existing rows</legend>
            {(["append", "replace"] as const).map((value) => (
              <label key={value} className="inline-flex min-h-6 items-center gap-2">
                <input
                  type="radio"
                  name={`${ids}-mode`}
                  checked={mode === value}
                  onChange={() => setMode(value)}
                  className="size-4 accent-primary"
                />
                {value === "append" ? "Append the imported rows" : "Replace the table's rows"}
              </label>
            ))}
          </fieldset>
        </>
      ) : null}
      <DialogFooter>
        <button type="button" className={secondary} onClick={onDone}>
          Cancel
        </button>
        <button
          type="button"
          className={primary}
          disabled={!csv || imported.length === 0 || Boolean(preview?.refusal)}
          onClick={doImport}
        >
          {preview?.count
            ? `Import with ${preview.count} problem${preview.count === 1 ? "" : "s"}`
            : "Import"}
        </button>
      </DialogFooter>
    </div>
  );
}

export function CsvImportDialog() {
  const tableId = useStore(dataGridStore, (s) => s.csvTableId);
  const table = useEditor((s) => s.model.schema.tables.find((t) => t.id === tableId));
  const close = () => dataGridStore.getState().closeEntryDialogs();
  return (
    <Dialog
      open={tableId !== null && table !== undefined}
      onOpenChange={(open) => (open ? undefined : close())}
    >
      <DialogContent className="max-h-[90vh] sm:max-w-4xl">
        <DialogTitle className="text-base font-semibold text-ink">
          Import CSV into {table?.name}
        </DialogTitle>
        <DialogDescription className="text-muted-foreground">
          UTF-8, comma or semicolon, a header line, at most 1,000 rows and 1 MB. The file stays in
          your browser.
        </DialogDescription>
        {table ? <Body key={table.id} table={table} onDone={close} /> : null}
      </DialogContent>
    </Dialog>
  );
}
