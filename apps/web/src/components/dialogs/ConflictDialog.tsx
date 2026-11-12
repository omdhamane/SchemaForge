/**
 * "This project changed elsewhere" (feature 004, T078; FR-023, US3 AS3 – AS5,
 * contracts/editor-ui.md §4). Shown when a save was refused because another revision was saved
 * since the project was opened. "Save as copy" (the default) keeps the local model as a new
 * project; "Reload latest" asks once more before discarding it. Escape keeps the edits; autosave
 * stays stopped until the user chooses.
 */
import { useRef, useState } from "react";
import { useStore } from "zustand";
import type { Autosave } from "@/app/projects/autosaveController";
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

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export function ConflictDialog({
  autosave,
  onSaveAsCopy,
  onReload,
}: {
  autosave: Autosave;
  onSaveAsCopy(): Promise<void>;
  onReload(): Promise<void>;
}) {
  const state = useStore(autosave, (s) => s.state);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);
  const saveAsCopy = useRef<HTMLButtonElement>(null);
  const latest = state.kind === "conflict" ? state.latestRevision : null;
  const open = latest !== null && dismissed !== latest && !confirmReload;

  return (
    <>
      <AlertDialog open={open} onOpenChange={(next) => (next ? undefined : setDismissed(latest))}>
        <AlertDialogContent
          onOpenAutoFocus={(event) => {
            // "Save as copy" loses nothing, so it is the default (contracts/editor-ui.md §4).
            event.preventDefault();
            saveAsCopy.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>This project changed elsewhere</AlertDialogTitle>
            <AlertDialogDescription>
              Revision {latest} was saved after you opened it. Your changes are still here.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={focusRing} onClick={() => setConfirmReload(true)}>
              Reload latest
            </AlertDialogCancel>
            <AlertDialogAction
              ref={saveAsCopy}
              className={focusRing}
              onClick={() => void onSaveAsCopy()}
            >
              Save as copy
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={confirmReload}
        onOpenChange={(next) => {
          if (next) return;
          // Cancel goes back to the choice; the edits are still there.
          setConfirmReload(false);
          setDismissed(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard your changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Discard your changes and load revision {latest}?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className={focusRing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={focusRing}
              onClick={() => {
                setConfirmReload(false);
                void onReload();
              }}
            >
              Discard and reload
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
