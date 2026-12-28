/**
 * Permanent delete (feature 015, FR-006): the user types the schema's exact name before Delete is
 * enabled. Says what goes: the schema, every revision, its sandbox runs and worksheet sessions.
 */
import { Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { Outcome } from "@/app/projects/manageStore";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export function DeleteSchemaDialog({
  name,
  onCancel,
  onDelete,
}: {
  /** The schema to delete; null keeps the dialog closed. */
  name: string | null;
  onCancel(): void;
  onDelete(): Promise<Outcome>;
}) {
  return (
    <AlertDialog open={name !== null} onOpenChange={(next) => (next ? undefined : onCancel())}>
      <AlertDialogContent>
        {name !== null && <DeleteForm name={name} onDelete={onDelete} />}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteForm({ name, onDelete }: { name: string; onDelete(): Promise<Outcome> }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = useId();
  const matches = typed === name;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    const result = await onDelete();
    setBusy(false);
    if (!result.ok) setError(result.message);
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="contents">
      <AlertDialogHeader>
        <AlertDialogTitle className="wrap-anywhere">Delete &ldquo;{name}&rdquo;?</AlertDialogTitle>
        <AlertDialogDescription>
          This permanently deletes the schema, all its revisions, and its sandbox runs and worksheet
          sessions. It can&apos;t be undone. To archive it instead, cancel and choose Archive.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <div className="min-w-0">
        <label htmlFor={`${ids}-confirm`} className="block text-sm font-medium wrap-anywhere">
          Type <span className="font-mono font-semibold">{name}</span> to confirm
        </label>
        <input
          id={`${ids}-confirm`}
          value={typed}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setTyped(event.target.value)}
          aria-describedby={error ? `${ids}-error` : undefined}
          className={`mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm ${focusRing}`}
        />
        {error && (
          <p id={`${ids}-error`} role="alert" className="mt-1 text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <AlertDialogFooter>
        <AlertDialogCancel className={focusRing}>Cancel</AlertDialogCancel>
        <button
          type="submit"
          disabled={!matches || busy}
          className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-destructive px-4 text-sm font-medium text-white disabled:opacity-60 ${focusRing}`}
        >
          <Trash2 aria-hidden="true" className="size-4" />
          {busy ? "Deleting…" : "Delete permanently"}
        </button>
      </AlertDialogFooter>
    </form>
  );
}
