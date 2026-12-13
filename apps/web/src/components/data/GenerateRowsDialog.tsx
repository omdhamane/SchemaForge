/**
 * "Generate sample rows" (feature 011; FR-010 – FR-016, FR-020; spec US2): a row count per table,
 * a seed and "Replace existing rows". One data command for all tables (one undo step); an impossible
 * request changes nothing and says why.
 */
import { useId, useState } from "react";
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
import { generateSampleRows } from "@/domain/commands/dataCommands";
import type { Table } from "@/domain/model";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const primary = `inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground ${focusRing}`;
const secondary = `inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 text-sm font-medium text-ink hover:bg-muted ${focusRing}`;
const field = `h-8 w-24 rounded border border-sf-input-border bg-surface px-2 text-sm ${focusRing}`;

function Body({
  tables,
  preselect,
  onDone,
}: {
  tables: Table[];
  preselect: string | null;
  onDone(): void;
}) {
  const editor = useEditorStoreApi();
  const ids = useId();
  const [counts, setCounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      tables.map((t) => [t.id, t.id === preselect || preselect === null ? "10" : "0"]),
    ),
  );
  const [seed, setSeed] = useState("1");
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generate = () => {
    const parsed = Object.fromEntries(tables.map((t) => [t.id, Number(counts[t.id] || 0)]));
    if (Object.values(parsed).some((n) => !Number.isInteger(n) || n < 0 || n > 1000)) {
      setError("Each row count must be a whole number from 0 to 1,000.");
      return;
    }
    if (!/^-?\d+$/.test(seed.trim())) {
      setError("The seed must be a whole number.");
      return;
    }
    const total = Object.values(parsed).reduce((a, b) => a + b, 0);
    const result = editor
      .getState()
      .dispatch(generateSampleRows({ counts: parsed, seed: Number(seed), replace }));
    if (!result.ok) {
      setError(result.reason);
      return;
    }
    const filled = Object.values(parsed).filter((n) => n > 0).length;
    dataGridStore
      .getState()
      .say(
        `Generated ${total} row${total === 1 ? "" : "s"} in ${filled} table${filled === 1 ? "" : "s"}.`,
      );
    onDone();
  };

  return (
    <form
      className="flex flex-col gap-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        generate();
      }}
    >
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-semibold text-ink">Rows per table</legend>
        <div className="grid max-h-[40vh] grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 overflow-y-auto">
          {tables.map((t) => (
            <label key={t.id} className="contents">
              <span className="text-ink">{t.name || "(unnamed)"}</span>
              <input
                type="number"
                min={0}
                max={1000}
                inputMode="numeric"
                value={counts[t.id] ?? "0"}
                onChange={(e) => setCounts({ ...counts, [t.id]: e.target.value })}
                className={field}
              />
            </label>
          ))}
        </div>
      </fieldset>
      <label className="inline-flex items-center gap-2">
        Seed
        <input
          id={`${ids}-seed`}
          inputMode="numeric"
          value={seed}
          onChange={(e) => setSeed(e.target.value)}
          className={field}
        />
        <span className="text-muted-foreground">The same seed gives the same rows.</span>
      </label>
      <label className="inline-flex min-h-6 items-center gap-2">
        <input
          type="checkbox"
          checked={replace}
          onChange={(e) => setReplace(e.target.checked)}
          className="size-4 accent-primary"
        />
        Replace the existing rows of the tables I generate
      </label>
      <p className="text-muted-foreground">
        Parents are filled first and foreign keys point at existing rows. Identity columns are left
        to the database unless a foreign key refers to them; defaulted columns outside keys use
        their default.
      </p>
      {error ? (
        <p role="alert" className="font-medium text-error">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <button type="button" className={secondary} onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className={primary}>
          Generate
        </button>
      </DialogFooter>
    </form>
  );
}

export function GenerateRowsDialog() {
  const request = useStore(dataGridStore, (s) => s.generateFor);
  const tables = useEditor((s) => s.model.schema.tables);
  const close = () => dataGridStore.getState().closeEntryDialogs();
  return (
    <Dialog open={request !== null} onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent className="sm:max-w-lg">
        <DialogTitle className="text-base font-semibold text-ink">Generate sample rows</DialogTitle>
        <DialogDescription className="text-muted-foreground">
          Values follow each column's type, size and keys, so the rows pass the data checks.
        </DialogDescription>
        {request ? <Body tables={tables} preselect={request.tableId} onDone={close} /> : null}
      </DialogContent>
    </Dialog>
  );
}
