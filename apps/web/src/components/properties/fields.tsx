/**
 * Form fields for the Properties panel. Text and number fields keep a local draft and commit on
 * Enter or blur; Escape reverts. A rejected commit (e.g. duplicate name) shows an inline error
 * linked with aria-describedby and announced via role="alert".
 */
import { useId, useState, type ReactNode } from "react";

const inputClass = [
  "h-8 w-full rounded-md border border-input bg-surface px-2 text-sm text-ink",
  "placeholder:text-muted-foreground",
  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring",
  "disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground",
  "aria-invalid:border-error",
].join(" ");

export const selectClass = inputClass;

export function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

/** Returns an error message to show, or null if the commit was accepted. */
export type Commit<T> = (value: T) => string | null;

interface DraftFieldProps<T> {
  id?: string;
  label: string;
  value: T;
  /** Converts the draft text to a value; return undefined for "invalid, revert". */
  parse(text: string): T | undefined;
  format(value: T): string;
  onCommit: Commit<T>;
  type?: "text" | "number";
  placeholder?: string;
  disabled?: boolean;
  min?: number;
  max?: number;
  description?: string;
  /** After Enter, once the value is committed (or unchanged). */
  onEnter?(): void;
  /** After Escape reverts the draft. */
  onEscape?(): void;
  /** After leaving the field (its commit has run). */
  onLeave?(event: React.FocusEvent<HTMLInputElement>): void;
}

function DraftField<T>({
  id,
  label,
  value,
  parse,
  format,
  onCommit,
  type = "text",
  placeholder,
  disabled,
  min,
  max,
  description,
  onEnter,
  onEscape,
  onLeave,
}: DraftFieldProps<T>) {
  const generated = useId();
  const inputId = id ?? generated;
  const errorId = `${inputId}-error`;
  const descriptionId = `${inputId}-description`;
  const formatted = format(value);
  const [base, setBase] = useState(formatted);
  const [draft, setDraft] = useState(formatted);
  const [error, setError] = useState<string | null>(null);

  // Follow external changes (another field, a command): reset the draft during render when the
  // committed value changes (React's "adjust state when a prop changes" pattern, no effect).
  if (base !== formatted) {
    setBase(formatted);
    setDraft(formatted);
    setError(null);
  }

  /** Returns true if the value is now committed (or was unchanged). */
  const commit = (): boolean => {
    // Rule 11: a saved file must contain only well-formed Unicode (e.g. no unpaired surrogates
    // from a bad paste), so such text is never committed to the model.
    if (!draft.isWellFormed()) {
      setError("Contains invalid Unicode text. Retype or paste it again.");
      return false;
    }
    const parsed = parse(draft);
    if (parsed === undefined) {
      setDraft(formatted);
      setError(null);
      return true;
    }
    if (format(parsed) === formatted) {
      setError(null);
      return true;
    }
    const problem = onCommit(parsed);
    setError(problem);
    return problem === null;
  };

  const describedBy = [error ? errorId : null, description ? descriptionId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <Field label={label} htmlFor={inputId}>
      <input
        id={inputId}
        type={type}
        inputMode={type === "number" ? "numeric" : undefined}
        className={inputClass}
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        min={min}
        max={max}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(event) => {
          commit();
          onLeave?.(event);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (commit()) onEnter?.();
          } else if (e.key === "Escape") {
            setDraft(formatted);
            setError(null);
            onEscape?.();
          }
        }}
      />
      {description ? (
        <p id={descriptionId} className="text-xs text-muted-foreground">
          {description}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-error">
          {error}
        </p>
      ) : null}
    </Field>
  );
}

// Converters are module-level so they are stable across renders (DraftField depends on them).
const identity = (s: string) => s;
const parseOptionalText = (text: string) => (text.trim() === "" ? null : text);
const formatOptional = (v: string | null) => v ?? "";
const parseOptionalInteger = (text: string): number | null | undefined => {
  if (text.trim() === "") return null;
  const n = Number(text);
  return Number.isInteger(n) ? n : undefined;
};
const formatOptionalNumber = (v: number | null) => (v === null ? "" : String(v));
const parseInteger = (text: string): number | undefined => {
  const n = Number(text);
  return text.trim() !== "" && Number.isInteger(n) ? n : undefined;
};
const formatNumber = (v: number) => String(v);

export function TextField(props: Omit<DraftFieldProps<string>, "parse" | "format" | "type">) {
  return <DraftField<string> {...props} parse={identity} format={identity} />;
}

/** Text field where an empty value means null (optional names, defaults). */
export function OptionalTextField(
  props: Omit<DraftFieldProps<string | null>, "parse" | "format" | "type">,
) {
  return <DraftField<string | null> {...props} parse={parseOptionalText} format={formatOptional} />;
}

/** Integer field where empty means null. Non-integers revert. */
export function OptionalIntegerField(
  props: Omit<DraftFieldProps<number | null>, "parse" | "format" | "type">,
) {
  return (
    <DraftField<number | null>
      {...props}
      type="number"
      parse={parseOptionalInteger}
      format={formatOptionalNumber}
    />
  );
}

/** Integer field that must have a value. */
export function IntegerField(props: Omit<DraftFieldProps<number>, "parse" | "format" | "type">) {
  return <DraftField<number> {...props} type="number" parse={parseInteger} format={formatNumber} />;
}

export function CheckboxField({
  label,
  checked,
  disabled,
  onChange,
  description,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange(checked: boolean): void;
  description?: string;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 accent-sf-navy focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed"
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? `${id}-description` : undefined}
        onChange={(e) => onChange(e.target.checked)}
      />
      <div className="flex flex-col">
        <label htmlFor={id} className="text-sm text-ink">
          {label}
        </label>
        {description ? (
          <span id={`${id}-description`} className="text-xs text-muted-foreground">
            {description}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function IconButton({
  label,
  onClick,
  disabled,
  children,
  tone = "neutral",
}: {
  label: string;
  onClick(): void;
  disabled?: boolean;
  children: ReactNode;
  tone?: "neutral" | "danger";
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={[
        "inline-flex size-7 items-center justify-center rounded-md",
        tone === "danger" ? "text-error hover:bg-muted" : "text-ink hover:bg-muted",
        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring",
        "disabled:cursor-not-allowed disabled:text-muted-foreground disabled:hover:bg-transparent",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

export function SectionHeading({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h3 id={id} className="text-sm font-semibold text-ink">
      {children}
    </h3>
  );
}
