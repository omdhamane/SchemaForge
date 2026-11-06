/** Error message dialog, e.g. "Cannot open broken.json" (T077, FR-084). */
import { useStore } from "zustand";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { uiStore } from "@/app/ui";

export function MessageDialog() {
  const alert = useStore(uiStore, (s) => s.alert);
  const close = useStore(uiStore, (s) => s.closeAlert);

  return (
    <AlertDialog open={alert !== null} onOpenChange={(open) => (open ? undefined : close())}>
      {alert ? (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{alert.title}</AlertDialogTitle>
            <AlertDialogDescription>{alert.message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              onClick={close}
            >
              OK
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      ) : null}
    </AlertDialog>
  );
}
