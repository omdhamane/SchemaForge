/**
 * "Export image" (feature 008; FR-002 – FR-004, FR-022, FR-040 – FR-042; contracts/export-ui.md
 * §2). Native radio groups (arrow keys within a group, Tab between groups), the output size and
 * file name, and Export / Cancel. Scale and background are PNG-only and hidden for SVG. The
 * polite announcement lives outside the dialog, so it is heard after the dialog closes.
 */
import { useEffect, useId, useRef } from "react";
import { useStore } from "zustand";
import type { ExportStore } from "@/app/export/store";
import type { ExportOptions } from "@/app/export/options";
import { PNG_MAX_SIDE } from "@/domain/export/pngLimits";
import { useEditor } from "@/app/store";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const primary = `inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground aria-disabled:opacity-60 ${focusRing}`;
const secondary = `inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 text-sm font-medium text-ink hover:bg-muted ${focusRing}`;

const n = (value: number) => value.toLocaleString("en-US");

export function ExportImageAnnouncer({ store }: { store: ExportStore }) {
  const announcement = useStore(store, (s) => s.announcement);
  const id = useStore(store, (s) => s.announceId);
  return (
    <p role="status" aria-live="polite" className="sr-only" data-testid="export-announcement">
      <span key={id}>{announcement}</span>
    </p>
  );
}

interface Choice<K extends keyof ExportOptions> {
  value: ExportOptions[K];
  label: string;
  hint?: string;
}

function RadioGroup<K extends keyof ExportOptions>({
  store,
  field,
  legend,
  choices,
  firstRef,
}: {
  store: ExportStore;
  field: K;
  legend: string;
  choices: Array<Choice<K>>;
  firstRef?: React.Ref<HTMLInputElement>;
}) {
  const value = useStore(store, (s) => s.options[field]);
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm font-semibold text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {choices.map((choice) => (
          <label
            key={String(choice.value)}
            className="inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-md border border-input px-3 py-1 text-sm text-ink has-checked:border-primary has-checked:bg-muted has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring"
          >
            <input
              ref={choice.value === value ? firstRef : undefined}
              type="radio"
              name={name}
              className="size-4 accent-primary"
              checked={choice.value === value}
              onChange={() =>
                store.getState().setOptions({ [field]: choice.value } as Partial<ExportOptions>)
              }
            />
            <span>
              {choice.label}
              {choice.hint ? <span className="text-muted-foreground"> {choice.hint}</span> : null}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Options({ store }: { store: ExportStore }) {
  const options = useStore(store, (s) => s.options);
  const status = useStore(store, (s) => s.status);
  const error = useStore(store, (s) => s.error);
  // Re-read on every model change, so the size line stays right while the dialog is open.
  useEditor((s) => s.model);
  const preview = store.getState().preview();
  const first = useRef<HTMLInputElement>(null);
  const exporting = status === "exporting";
  const blocked = exporting || preview.tooLarge;

  useEffect(() => {
    first.current?.focus();
  }, []);

  return (
    <>
      <div className="flex flex-col gap-4">
        <RadioGroup
          store={store}
          field="format"
          legend="Format"
          firstRef={first}
          choices={[
            { value: "svg", label: "SVG", hint: "(scalable)" },
            { value: "png", label: "PNG", hint: "(bitmap)" },
          ]}
        />
        <RadioGroup
          store={store}
          field="area"
          legend="Area"
          choices={[
            { value: "whole", label: "Whole diagram" },
            { value: "view", label: "Current view" },
          ]}
        />
        {options.format === "png" ? (
          <>
            <RadioGroup
              store={store}
              field="scale"
              legend="Scale"
              choices={[
                { value: 1, label: "1x" },
                { value: 2, label: "2x" },
              ]}
            />
            <RadioGroup
              store={store}
              field="background"
              legend="Background"
              choices={[
                { value: "white", label: "White" },
                { value: "transparent", label: "Transparent" },
              ]}
            />
          </>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground" data-testid="export-summary">
        {options.format === "png"
          ? `${n(preview.size.width)} × ${n(preview.size.height)} px`
          : "Scalable"}{" "}
        · <span className="text-ink">{preview.fileName}</span>
      </p>
      {options.area === "view" && preview.tables === 0 ? (
        <p className="text-sm text-ink">The current view holds no table.</p>
      ) : null}
      {preview.tooLarge ? (
        <p role="alert" className="text-sm text-error">
          This PNG would be {n(preview.size.width)} × {n(preview.size.height)} px, more than
          browsers can draw ({n(PNG_MAX_SIDE)} px per side, 100 million pixels). Choose 1x, Current
          view or SVG.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <button type="button" className={secondary} onClick={() => store.getState().close()}>
          Cancel
        </button>
        <button
          type="button"
          className={primary}
          aria-disabled={blocked || undefined}
          onClick={() => {
            if (!blocked) void store.getState().run();
          }}
        >
          {exporting ? "Exporting…" : "Export"}
        </button>
      </DialogFooter>
    </>
  );
}

function Empty({ store }: { store: ExportStore }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
  }, []);
  return (
    <>
      <p className="text-sm text-ink">There is nothing to export yet. Add a table first.</p>
      <DialogFooter>
        <button
          ref={close}
          type="button"
          className={secondary}
          onClick={() => store.getState().close()}
        >
          Close
        </button>
      </DialogFooter>
    </>
  );
}

export function ExportImageDialog({ store }: { store: ExportStore }) {
  const open = useStore(store, (s) => s.open);
  const empty = useEditor((s) => s.model.schema.tables.length === 0);
  return (
    <>
      <ExportImageAnnouncer store={store} />
      <Dialog open={open} onOpenChange={(next) => (next ? undefined : store.getState().close())}>
        <DialogContent
          className="sm:max-w-md"
          onOpenAutoFocus={(event) => {
            // The first option (or Close) focuses itself.
            event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            // Back to the control that was focused when the dialog opened (FR-040).
            const target = store.getState().returnFocus;
            if (target?.isConnected) {
              event.preventDefault();
              target.focus();
            }
          }}
        >
          <DialogTitle className="text-base font-semibold text-ink">Export image</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            Download the diagram as a picture. Nothing leaves your browser.
          </DialogDescription>
          {open ? empty ? <Empty store={store} /> : <Options store={store} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
