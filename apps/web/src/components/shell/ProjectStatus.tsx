/**
 * The save status and the archived banner of a server project (feature 004, T077, T080; FR-015,
 * FR-025, contracts/editor-ui.md §4). The status is a polite live region; the text is the signal,
 * the icon only repeats it.
 */
import { AlertTriangle, Archive, Check, Circle, Loader2 } from "lucide-react";
import { useStore } from "zustand";
import type { Autosave, SaveState } from "@/app/projects/autosaveController";

function timeText(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function saveStatusText(state: SaveState): string {
  switch (state.kind) {
    case "saved":
      return state.at === null ? "Saved" : `Saved ${timeText(state.at)}`;
    case "saving":
      return "Saving…";
    case "dirty":
      return "Unsaved changes";
    case "retrying":
      return "Not saved — retrying";
    case "readOnly":
      return "Archived — read-only";
    default:
      return "Not saved";
  }
}

export function SaveStatus({ autosave }: { autosave: Autosave }) {
  const state = useStore(autosave, (s) => s.state);
  const text = saveStatusText(state);
  const icon =
    state.kind === "saved" ? (
      <Check className="size-3.5" />
    ) : state.kind === "saving" ? (
      <Loader2 className="size-3.5 motion-safe:animate-spin" />
    ) : state.kind === "dirty" ? (
      <Circle className="size-2.5 fill-current" />
    ) : state.kind === "readOnly" ? (
      <Archive className="size-3.5" />
    ) : (
      <AlertTriangle className="size-3.5" />
    );
  return (
    <p role="status" aria-live="polite" className="flex shrink-0 items-center gap-1.5 text-xs">
      <span aria-hidden="true">{icon}</span>
      <span>{text}</span>
    </p>
  );
}

export function ArchivedBanner({ onRestore }: { onRestore(): void }) {
  return (
    <div
      role="region"
      aria-label="Archived project"
      className="flex items-center gap-3 border-b border-border bg-muted px-4 py-2 text-sm text-foreground"
    >
      <Archive aria-hidden="true" className="size-4" />
      <span>This project is archived and read-only.</span>
      <button
        type="button"
        onClick={onRestore}
        className="ml-auto inline-flex h-8 items-center rounded-md border border-input bg-background px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        Restore to list
      </button>
    </div>
  );
}
