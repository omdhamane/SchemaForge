/**
 * "Discard unsaved changes?" (T076, FR-085). Shown before New model / Open when the model has
 * unsaved changes; Escape or Cancel keeps the current model. Focus returns to where it was when
 * the question was asked (WCAG 2.4.3), or to the canvas after the model was replaced.
 */
import { useStore } from "zustand";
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
import { focusCanvas, uiStore } from "@/app/ui";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export function UnsavedChangesDialog() {
  const pending = useStore(uiStore, (s) => s.unsaved);
  const answer = useStore(uiStore, (s) => s.answerDiscard);

  return (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => (open ? undefined : answer(false))}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = uiStore.getState().dialogReturnFocus;
          if (target?.isConnected) target.focus();
          else focusCanvas();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
          <AlertDialogDescription>
            The current model has changes that are not saved to a file. They will be lost.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className={focusRing} onClick={() => answer(false)}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            className={`${focusRing} bg-error text-sf-white hover:bg-error/90`}
            onClick={() => answer(true)}
          >
            Discard changes
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
