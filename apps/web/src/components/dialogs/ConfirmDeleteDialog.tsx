/**
 * Delete confirmation (T053, FR-013, Edge Cases). Lists everything that will also be removed or
 * changed. Built on Radix AlertDialog (focus trap, Escape cancels). On close, focus returns to the
 * element that opened it, or to the canvas tab stop if that element was removed (e.g. the
 * deleted table's node).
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

export function ConfirmDeleteDialog() {
  const request = useStore(uiStore, (s) => s.confirm);
  const close = useStore(uiStore, (s) => s.closeConfirm);

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => (open ? undefined : close())}>
      {request ? (
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (request.focusAfter) return request.focusAfter();
            const target = request.returnFocus;
            if (target?.isConnected) target.focus();
            else focusCanvas();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{request.title}</AlertDialogTitle>
            <AlertDialogDescription>{request.description}</AlertDialogDescription>
          </AlertDialogHeader>
          {request.items.length > 0 ? (
            <ul aria-label="Also affected" className="list-disc space-y-1 pl-5 text-sm text-ink">
              {request.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel className={focusRing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={`${focusRing} bg-error text-sf-white hover:bg-error/90`}
              onClick={() => request.onConfirm()}
            >
              {request.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
  );
}
