/**
 * In-place name editing on the canvas (feature 006, T033 – T034; FR-016 – FR-018, FR-020,
 * contracts/ui-commands.md "In-place editing"). An input with the name selected; Enter or leaving
 * the field commits through the same rename commands and messages as the properties panel; Escape
 * cancels and returns focus. `nodrag nopan` keeps pointer events in the field from moving the
 * canvas. Enter in a column name also adds the next column (`onEnter`).
 */
import { useId, useLayoutEffect, useRef, useState } from "react";

export function InlineName({
  id,
  label,
  value,
  onCommit,
  onEnter,
  onEscape,
  onDone,
  className = "",
}: {
  id: string;
  label: string;
  value: string;
  /** Applies the name; returns an error message to show, or null. */
  onCommit(name: string): string | null;
  /** After a successful commit with Enter. */
  onEnter?(): void;
  /** Escape: the edit is cancelled (and, for a new column, the column may be removed). */
  onEscape?(): void;
  /** Editing ended (committed or cancelled); `refocus` when focus should go back to the node. */
  onDone(refocus: boolean): void;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const errorId = `${useId()}-error`;
  // Enter and Escape end the edit themselves; the blur that follows must not commit again.
  const ended = useRef(false);

  // Before paint, so a key pressed right after the edit starts goes into the field.
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const commit = (): boolean => {
    if (!draft.isWellFormed()) {
      setError("Contains invalid Unicode text. Retype or paste it again.");
      return false;
    }
    if (draft === value) return true;
    const problem = onCommit(draft);
    setError(problem);
    return problem === null;
  };

  return (
    <span className={`nodrag nopan block ${className}`}>
      <input
        ref={input}
        id={id}
        aria-label={label}
        value={draft}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onBlur={() => {
          if (ended.current) return;
          // Leaving with an invalid name keeps the old one (the message can't be read any more).
          if (!commit()) setDraft(value);
          onDone(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            if (!commit()) return;
            ended.current = true;
            if (onEnter) onEnter();
            else onDone(true);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            ended.current = true;
            if (onEscape) onEscape();
            else onDone(true);
          }
        }}
        className="h-7 w-full rounded-input border border-sf-input-border bg-surface px-1.5 text-sm font-normal text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring aria-invalid:border-error"
      />
      {error ? (
        <span
          id={errorId}
          role="alert"
          className="mt-1 block rounded bg-surface px-1 text-xs font-medium text-error"
        >
          {error}
        </span>
      ) : null}
    </span>
  );
}
